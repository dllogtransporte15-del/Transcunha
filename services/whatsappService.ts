import QRCode from 'qrcode';
import { supabase } from '../supabase';
import type { 
  WhatsAppInstance, 
  WhatsAppTemplate, 
  WhatsAppQueueItem, 
  WhatsAppTriggerEvent,
  WhatsAppMessageType,
  WhatsAppChat,
  WhatsAppChatMessage,
  WhatsAppAutomationRule
} from '../types/whatsapp';

const STORAGE_INSTANCE_KEY = 'transcunha_wa_instance_local';
const STORAGE_TEMPLATES_KEY = 'transcunha_wa_templates_local';
const STORAGE_QUEUE_KEY = 'transcunha_wa_queue_local';
const STORAGE_GATEWAY_CONFIG_KEY = 'transcunha_wa_gateway_config';
const STORAGE_CHATS_KEY = 'transcunha_wa_chats_local';
const STORAGE_CHAT_MSGS_KEY = 'transcunha_wa_chat_messages_local';
const STORAGE_RULES_KEY = 'transcunha_wa_automation_rules_local';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(val?: string | null): boolean {
  return Boolean(val && UUID_REGEX.test(val));
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface WhatsAppGatewayConfig {
  url: string;
  apiKey: string;
  instanceName: string;
}

export const CLOUD_GATEWAY_DEFAULT: WhatsAppGatewayConfig = {
  url: '',
  apiKey: '',
  instanceName: 'transcunha_principal'
};

/**
 * Link oficial de download/instalação do Aplicativo Transcunha e rodapé padrão
 * anexado automaticamente em todas as mensagens de disparo.
 */
export const TRANSCUNHA_APP_DOWNLOAD_URL = 'https://www.transcunha.digital/baixar-app';

export const TRANSCUNHA_APP_FOOTER =
  `\n\n📲 *Baixe o Aplicativo da Transcunha!*\n` +
  `Confira todo o seu histórico de documentações, comprovantes e fretes direto no seu celular:\n` +
  `👉 ${TRANSCUNHA_APP_DOWNLOAD_URL}`;

/**
 * Garante que toda mensagem de disparo contenha o convite e o link para baixar o aplicativo da Transcunha
 * ao final do texto, sem duplicar caso o link já esteja presente.
 */
export function appendTranscunhaAppFooter(message: string): string {
  const trimmed = String(message || '').trim();
  if (!trimmed) return trimmed;
  if (trimmed.includes('/baixar-app') || trimmed.includes(TRANSCUNHA_APP_DOWNLOAD_URL)) {
    return trimmed;
  }
  return `${trimmed}${TRANSCUNHA_APP_FOOTER}`;
}

/**
 * Obtém as configurações do servidor de Gateway do WhatsApp (Evolution API v2 - Oracle Cloud / VPS)
 */
export function getGatewayConfig(): WhatsAppGatewayConfig {
  const rawEnvUrl = ((import.meta as any).env?.VITE_WA_GATEWAY_URL || '').trim().replace(/\/+$/, '');
  const rawEnvKey = ((import.meta as any).env?.VITE_WA_GATEWAY_KEY || '').trim();
  const rawEnvInstance = ((import.meta as any).env?.VITE_WA_INSTANCE_NAME || '').trim();

  // Ignora variáveis legadas antigas do Railway (deixando o proxy serverless /api/whatsapp/proxy usar EVOLUTION_API_URL/KEY da Vercel)
  const isLegacyEnvRailway = rawEnvUrl.includes('.up.railway.app');
  const envUrl = isLegacyEnvRailway ? '' : rawEnvUrl;
  const envKey = isLegacyEnvRailway ? '' : rawEnvKey;
  const envInstance = (!rawEnvInstance || rawEnvInstance === 'transcunha_matriz')
    ? CLOUD_GATEWAY_DEFAULT.instanceName
    : rawEnvInstance;

  const local = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_GATEWAY_CONFIG_KEY) : null;
  if (local) {
    try {
      const parsed = JSON.parse(local);
      const savedUrl = String(parsed?.url || '').trim().replace(/\/+$/, '');
      const savedKey = String(parsed?.apiKey || '').trim();
      const savedInstance = String(parsed?.instanceName || '').trim() || envInstance;

      const isLegacyDeadRailway = savedUrl.includes('.up.railway.app');
      if (!isLegacyDeadRailway && savedUrl) {
        return {
          url: savedUrl,
          apiKey: savedKey || envKey,
          instanceName: savedInstance
        };
      }
    } catch { /* ignore */ }
  }

  return {
    url: envUrl,
    apiKey: envKey,
    instanceName: envInstance
  };
}

const GATEWAY_CONFIG_INSTANCE_KEY = '__gateway_config__';
const GATEWAY_CONFIG_ROW_ID = '00000000-0000-4000-8000-000000000001';

let cloudGatewayHydrationPromise: Promise<WhatsAppGatewayConfig> | null = null;
let cloudGatewayHydrated = false;
let cloudAutoHealAttempted = false;

/**
 * Lê a configuração compartilhada diretamente do Supabase (priorizando a linha isolada
 * em `whatsapp_instances` para evitar conflitos de escrita concorrente em `profile_permissions`,
 * com fallback para `profile_permissions.permissions.whatsapp_gateway_config`).
 */
async function readGatewayConfigFromCloud(): Promise<WhatsAppGatewayConfig | null> {
  // 1. Fonte primária isolada: linha dedicada em whatsapp_instances
  try {
    const { data, error } = await supabase
      .from('whatsapp_instances')
      .select('name, webhook_url, api_token')
      .eq('instance_key', GATEWAY_CONFIG_INSTANCE_KEY)
      .maybeSingle();

    if (!error && data) {
      const cleanUrl = String(data.webhook_url || '').trim().replace(/\/+$/, '');
      const cleanKey = String(data.api_token || '').trim();
      const cleanInstance = String(data.name || '').trim() || CLOUD_GATEWAY_DEFAULT.instanceName;
      if (cleanUrl && !cleanUrl.includes('.up.railway.app') && cleanKey && cleanKey !== 'managed_by_server') {
        return { url: cleanUrl, apiKey: cleanKey, instanceName: cleanInstance };
      }
    }
  } catch (err) {
    console.warn('[WhatsApp Gateway] Falha ao ler config em whatsapp_instances:', err);
  }

  // 2. Fonte secundária (fallback): profile_permissions.permissions.whatsapp_gateway_config
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', 1)
      .maybeSingle();

    const cloudCfg = (data?.permissions as any)?.whatsapp_gateway_config;
    if (!error && cloudCfg && typeof cloudCfg === 'object') {
      const cleanUrl = String(cloudCfg.url || '').trim().replace(/\/+$/, '');
      const cleanKey = String(cloudCfg.apiKey || '').trim();
      const cleanInstance = String(cloudCfg.instanceName || '').trim() || CLOUD_GATEWAY_DEFAULT.instanceName;
      if (cleanUrl && !cleanUrl.includes('.up.railway.app') && cleanKey) {
        return { url: cleanUrl, apiKey: cleanKey, instanceName: cleanInstance };
      }
    }
  } catch (err) {
    console.warn('[WhatsApp Gateway] Falha ao ler config em profile_permissions:', err);
  }

  return null;
}

/**
 * Carrega a configuração global do Gateway WhatsApp salva na nuvem (Supabase)
 * para que qualquer operador autorizado em qualquer dispositivo/navegador
 * já abra com o servidor e instância configurados automaticamente.
 */
export async function hydrateGatewayConfigFromCloud(forceRefresh: boolean = false): Promise<WhatsAppGatewayConfig> {
  if (cloudGatewayHydrated && !forceRefresh) {
    return getGatewayConfig();
  }
  if (cloudGatewayHydrationPromise && !forceRefresh) {
    return cloudGatewayHydrationPromise;
  }

  cloudGatewayHydrationPromise = (async () => {
    const cloudCfg = await readGatewayConfigFromCloud();
    if (cloudCfg && cloudCfg.url && cloudCfg.apiKey) {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(STORAGE_GATEWAY_CONFIG_KEY, JSON.stringify(cloudCfg));
        } catch { /* ignore */ }
      }
      cloudGatewayHydrated = true;
      return cloudCfg;
    }

    cloudGatewayHydrated = true;
    return getGatewayConfig();
  })();

  try {
    return await cloudGatewayHydrationPromise;
  } finally {
    cloudGatewayHydrationPromise = null;
  }
}

/**
 * Garante que a configuração do gateway (URL + API Key) foi hidratada da nuvem
 * antes de qualquer chamada autenticada ao servidor WhatsApp.
 */
async function ensureGatewayConfig(): Promise<WhatsAppGatewayConfig> {
  const current = getGatewayConfig();
  if (cloudGatewayHydrated && current.url && current.apiKey) {
    return current;
  }
  return hydrateGatewayConfigFromCloud(!current.url || !current.apiKey);
}

/**
 * Se este dispositivo possui uma configuração VALIDADA (HTTP 200 autenticado) e a nuvem
 * ainda não tem essa mesma configuração salva, sincroniza automaticamente em segundo plano.
 */
async function autoHealCloudGatewayConfigIfNeeded(verifiedCfg: WhatsAppGatewayConfig): Promise<void> {
  if (cloudAutoHealAttempted || !verifiedCfg.url || !verifiedCfg.apiKey) return;
  cloudAutoHealAttempted = true;
  try {
    const existingCloud = await readGatewayConfigFromCloud();
    if (
      !existingCloud ||
      existingCloud.url !== verifiedCfg.url ||
      existingCloud.apiKey !== verifiedCfg.apiKey ||
      existingCloud.instanceName !== verifiedCfg.instanceName
    ) {
      await saveGatewayConfigToCloud(verifiedCfg);
    }
  } catch { /* ignore */ }
}

/**
 * Salva as configurações do servidor de Gateway localmente E na nuvem (Supabase)
 * em dois locais seguros (linha isolada em whatsapp_instances + espelho em profile_permissions)
 * para funcionar automaticamente em todos os dispositivos e operadores autorizados.
 */
export async function saveGatewayConfigToCloud(config: WhatsAppGatewayConfig): Promise<{ savedCloud: boolean; config: WhatsAppGatewayConfig }> {
  const sanitized: WhatsAppGatewayConfig = {
    url: (config.url || '').trim().replace(/\/+$/, ''),
    apiKey: (config.apiKey || '').trim(),
    instanceName: (config.instanceName || '').trim() || 'transcunha_principal'
  };

  saveGatewayConfig(sanitized);
  cloudGatewayHydrated = true;

  let savedPrimary = false;
  let savedMirror = false;

  // 1. Gravação primária isolada em whatsapp_instances (sem risco de sobrescrita por outros módulos)
  if (sanitized.url && sanitized.apiKey) {
    try {
      const { error: instErr } = await supabase
        .from('whatsapp_instances')
        .upsert(
          {
            id: GATEWAY_CONFIG_ROW_ID,
            name: sanitized.instanceName,
            instance_key: GATEWAY_CONFIG_INSTANCE_KEY,
            status: 'connected',
            api_token: sanitized.apiKey,
            webhook_url: sanitized.url,
            battery_level: 100,
            is_plugged: true,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'instance_key' }
        );
      if (!instErr) {
        savedPrimary = true;
      } else {
        console.warn('[WhatsApp Gateway] Não foi possível salvar config em whatsapp_instances:', instErr);
      }
    } catch (err) {
      console.warn('[WhatsApp Gateway] Erro ao salvar config em whatsapp_instances:', err);
    }
  }

  // 2. Espelho em profile_permissions (compatibilidade)
  try {
    const { data: existingRow } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', 1)
      .maybeSingle();

    const currentPermissions = (existingRow?.permissions && typeof existingRow.permissions === 'object')
      ? { ...(existingRow.permissions as Record<string, any>) }
      : {};

    currentPermissions.whatsapp_gateway_config = {
      url: sanitized.url,
      apiKey: sanitized.apiKey,
      instanceName: sanitized.instanceName,
      updatedAt: new Date().toISOString()
    };

    const { error } = await supabase
      .from('profile_permissions')
      .upsert({ id: 1, permissions: currentPermissions });

    if (!error) {
      savedMirror = true;
    } else {
      console.warn('[WhatsApp Gateway] Não foi possível salvar espelho em profile_permissions:', error);
    }
  } catch (err) {
    console.warn('[WhatsApp Gateway] Erro ao salvar espelho em profile_permissions:', err);
  }

  const savedCloud = savedPrimary || savedMirror;
  if (savedCloud) {
    broadcastWhatsAppEvent('gateway_config_updated', { config: sanitized }).catch(() => null);
  }

  return { savedCloud, config: sanitized };
}

/**
 * Salva as configurações do servidor de Gateway do WhatsApp no navegador local
 */
export function saveGatewayConfig(config: WhatsAppGatewayConfig): void {
  const sanitized: WhatsAppGatewayConfig = {
    url: (config.url || '').trim().replace(/\/+$/, ''),
    apiKey: (config.apiKey || '').trim(),
    instanceName: (config.instanceName || '').trim() || 'transcunha_principal'
  };
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_GATEWAY_CONFIG_KEY, JSON.stringify(sanitized));
  }
}

/**
 * Regras padrão de disparo automático (todas configuráveis por filial, cliente e locais de origem/destino)
 */
export const DEFAULT_WHATSAPP_AUTOMATION_RULES: WhatsAppAutomationRule[] = [
  {
    id: 'rule_gate_1_risk_pending',
    name: 'Gatilho 1 — Aguardando Cadastro e Seguradora',
    description: 'Avisa o motorista quando o cadastro e a análise da gerenciadora de risco são iniciados.',
    is_active: true,
    module: 'shipments',
    trigger_event: 'shipment.risk_pending',
    template_id: 'tpl_gate_1_risk_pending',
    recipient_mode: 'driver',
    scope_branch_ids: [],
    scope_client_ids: [],
    scope_origins: [],
    scope_destinations: [],
    send_attachments: false,
    delay_seconds: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'rule_gate_2_risk_approved',
    name: 'Gatilho 2 — Liberado para Carregamento',
    description: 'Envia dados completos do local de coleta, endereço e janela após aprovação cadastral/GR.',
    is_active: true,
    module: 'shipments',
    trigger_event: 'shipment.risk_approved',
    template_id: 'tpl_gate_2_risk_approved',
    recipient_mode: 'driver',
    scope_branch_ids: [],
    scope_client_ids: [],
    scope_origins: [],
    scope_destinations: [],
    send_attachments: false,
    delay_seconds: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'rule_gate_3_fiscal_emitted',
    name: 'Gatilho 3 — Emissão Fiscal & Documentos de Viagem',
    description: 'Dispara CT-e, MDF-e, NF-e, Carta Frete e Agendamento em PDF para o motorista.',
    is_active: true,
    module: 'shipments',
    trigger_event: 'shipment.fiscal_emitted',
    template_id: 'tpl_gate_3_fiscal_emitted',
    recipient_mode: 'driver',
    scope_branch_ids: [],
    scope_client_ids: [],
    scope_origins: [],
    scope_destinations: [],
    send_attachments: true,
    delay_seconds: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'rule_gate_4_advance_paid',
    name: 'Gatilho 4 — Comprovante de Adiantamento',
    description: 'Envia aviso e comprovante bancário assim que o adiantamento do frete é liberado.',
    is_active: true,
    module: 'shipments',
    trigger_event: 'shipment.advance_paid',
    template_id: 'tpl_gate_4_advance_paid',
    recipient_mode: 'driver',
    scope_branch_ids: [],
    scope_client_ids: [],
    scope_origins: [],
    scope_destinations: [],
    send_attachments: true,
    delay_seconds: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'rule_gate_5a_in_transit',
    name: 'Gatilho 5A — Agendamento ou Troca de NF-e',
    description: 'Notifica o motorista sobre o andamento de agendamento ou troca de nota fiscal.',
    is_active: true,
    module: 'shipments',
    trigger_event: 'shipment.in_transit',
    template_id: 'tpl_gate_5a_in_transit',
    recipient_mode: 'driver',
    scope_branch_ids: [],
    scope_client_ids: [],
    scope_origins: [],
    scope_destinations: [],
    send_attachments: false,
    delay_seconds: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'rule_gate_5b_awaiting_discharge',
    name: 'Gatilho 5B — Aguardando Descarga & Canhoto',
    description: 'Informa o local de descarga/destinatário e lembra o motorista de colher o canhoto.',
    is_active: true,
    module: 'shipments',
    trigger_event: 'shipment.awaiting_discharge',
    template_id: 'tpl_gate_5b_awaiting_discharge',
    recipient_mode: 'driver',
    scope_branch_ids: [],
    scope_client_ids: [],
    scope_origins: [],
    scope_destinations: [],
    send_attachments: false,
    delay_seconds: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'rule_gate_6_balance_paid',
    name: 'Gatilho 6 — Quitação de Saldo & Finalização',
    description: 'Envia o comprovante de saldo final e agradecimento ao concluir a viagem.',
    is_active: true,
    module: 'shipments',
    trigger_event: 'shipment.balance_paid',
    template_id: 'tpl_gate_6_balance_paid',
    recipient_mode: 'driver',
    scope_branch_ids: [],
    scope_client_ids: [],
    scope_origins: [],
    scope_destinations: [],
    send_attachments: true,
    delay_seconds: 2,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }
];

/**
 * Templates padrão de inicialização
 */
export const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplate[] = [
  {
    id: 'tpl_gate_1_risk_pending',
    name: 'Gatilho 1 - Aguardando Cadastro e Seguradora',
    trigger_event: 'shipment.risk_pending',
    description: 'Disparado quando o motorista é vinculado e a checagem cadastral/gerenciadora de risco é iniciada.',
    body_text: 'Olá, {{nome_motorista}}! Tudo bem? 🚛\n\nSeu cadastro para a viagem de {{origem}} com destino a {{destino}} foi iniciado com sucesso!\n\nNeste momento, seus dados e os do veículo estão em processo de validação cadastral e homologação junto à gerenciadora de risco / seguradora.\n\nAssim que obtivermos o retorno e a liberação, você receberá a confirmação por aqui. Qualquer dúvida ou documento pendente, entraremos em contato.',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Primeiro nome do motorista' },
      { tag: '{{origem}}', label: 'Origem', example: 'Santos - SP', description: 'Cidade e UF de coleta' },
      { tag: '{{destino}}', label: 'Destino', example: 'Uberlândia - MG', description: 'Cidade e UF de entrega' }
    ],
    attachment_type: 'none',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tpl_gate_2_risk_approved',
    name: 'Gatilho 2 - Aguardando Carregamento (Liberado)',
    trigger_event: 'shipment.risk_approved',
    description: 'Disparado quando o cadastro e a seguradora são aprovados, liberando o motorista para ir ao carregamento.',
    body_text: 'Boas notícias, {{nome_motorista}}! ✅\n\nSeu cadastro e liberação de risco foram APROVADOS! Você já está liberado para seguir ao local de carregamento.\n\n📍 Dados do Carregamento:\n• Local / Embarcador: {{nome_embarcador}}\n• Endereço: {{endereco_carregamento}}\n• Data / Janela: {{data_horario_carregamento}}\n\nPor favor, nos mantenha informados sobre a sua chegada e o início do carregamento. Boa viagem até o ponto de coleta!',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Primeiro nome do motorista' },
      { tag: '{{nome_embarcador}}', label: 'Embarcador', example: 'Bunge Alimentos', description: 'Nome da empresa/cliente' },
      { tag: '{{endereco_carregamento}}', label: 'Endereço Coleta', example: 'Rodovia BR 050, Km 45 - Pátio 2', description: 'Endereço completo de coleta' },
      { tag: '{{data_horario_carregamento}}', label: 'Janela de Carregamento', example: '28/09/2026 às 14:00', description: 'Data e hora prevista' }
    ],
    attachment_type: 'none',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tpl_gate_3_fiscal_emitted',
    name: 'Gatilho 3 - Emissão Fiscal & Documentos de Viagem',
    trigger_event: 'shipment.fiscal_emitted',
    description: 'Disparado ao avançar do fiscal para o adiantamento. Envia os PDFs anexados (CT-e, MDF-e, NF-e, Carta Frete).',
    body_text: '{{nome_motorista}}, seu embarque foi faturado e emitido fiscalmente! 📄📦\n\nSeguem em anexo todos os documentos oficiais da sua viagem:\n• CT-e (Conhecimento de Transporte)\n• MDF-e (Manifesto)\n• NF-e (Nota Fiscal)\n• Carta Frete\n{{#if agendamento}}• Comprovante de Agendamento{{/if}}\n\nPor favor, baixe e confira os arquivos anexados acima. O processo de pagamento do seu adiantamento já está em andamento no setor financeiro.',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Primeiro nome do motorista' },
      { tag: '{{numero_carga}}', label: 'Nº Embarque', example: 'SHP-1042', description: 'Código do embarque' }
    ],
    attachment_type: 'dynamic_cte',
    default_filename: 'Documentos_Viagem.pdf',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tpl_gate_4_advance_paid',
    name: 'Gatilho 4 - Comprovante de Adiantamento',
    trigger_event: 'shipment.advance_paid',
    description: 'Disparado na etapa Ag. Adiantamento ao anexar o comprovante e avançar, enviando o comprovante em anexo para o motorista.',
    body_text: 'Adiantamento realizado com sucesso, {{nome_motorista}}! 💵✅\n\nO pagamento referente ao adiantamento do seu frete já foi efetuado e o comprovante segue em anexo nesta mensagem.\n\n📋 Dados do Adiantamento:\n• Embarque: #{{numero_carga}}\n• Rota: {{origem}} → {{destino}}\n• Veículo: {{placa_veiculo}}\n• Valor do Adiantamento: R$ {{valor_adiantamento}}\n\nSeu embarque agora está atualizado e pronto para seguir viagem. Dirija com cuidado e nos mantenha informados sobre o seu trajeto!',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Primeiro nome do motorista' },
      { tag: '{{numero_carga}}', label: 'Nº Embarque', example: 'SHP-1042', description: 'Código do embarque' },
      { tag: '{{origem}}', label: 'Origem', example: 'Rio Verde, GO', description: 'Cidade de coleta' },
      { tag: '{{destino}}', label: 'Destino', example: 'Uberlândia, MG', description: 'Cidade de entrega' },
      { tag: '{{placa_veiculo}}', label: 'Placa do Veículo', example: 'ABC1D23', description: 'Placa do cavalo' },
      { tag: '{{valor_adiantamento}}', label: 'Valor Adiantamento', example: '3.500,00', description: 'Valor em R$ pago' }
    ],
    attachment_type: 'dynamic_voucher',
    default_filename: 'Comprovante_Adiantamento.pdf',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tpl_gate_5a_in_transit',
    name: 'Gatilho 5A - Agendamento ou Troca de NF-e',
    trigger_event: 'shipment.in_transit',
    description: 'Disparado quando a viagem atinge a etapa de agendamento ou troca de nota fiscal.',
    body_text: 'Olá, {{nome_motorista}}! 📋\n\nSua viagem está em andamento. Estamos acompanhando a programação:\n• Status atual: {{status_atual}}\n• Previsão: Nossa equipe está alinhando os detalhes operacionais e enviaremos qualquer atualização imediatamente por aqui.\n\nSe precisar de algum suporte durante a rota, estamos à disposição.',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Primeiro nome do motorista' },
      { tag: '{{status_atual}}', label: 'Status Atual', example: 'Aguardando Agendamento ou Troca/nfe', description: 'Status operacional da carga' }
    ],
    attachment_type: 'none',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tpl_gate_5b_awaiting_discharge',
    name: 'Gatilho 5B - Aguardando Descarga & Canhoto',
    trigger_event: 'shipment.awaiting_discharge',
    description: 'Disparado quando o veículo chega na fase de descarga no destino final.',
    body_text: 'Olá, {{nome_motorista}}! 🏁\n\nVocê está na etapa de entrega/descarga:\n📍 Local de Descarga: {{local_descarga}}\n• Destinatário: {{destinatario}}\n\n⚠️ Lembrete importante: Assim que a descarga for concluída, não se esqueça de colher o canhoto/ticket de pesagem assinado e carimbado e enviar a foto pelo nosso aplicativo para liberação do saldo.',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Primeiro nome do motorista' },
      { tag: '{{local_descarga}}', label: 'Local Descarga', example: 'Armazém Geral - Campinas SP', description: 'Ponto de entrega' },
      { tag: '{{destinatario}}', label: 'Destinatário', example: 'Nestlé Brasil Ltda', description: 'Nome do recebedor' }
    ],
    attachment_type: 'none',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tpl_gate_6_balance_paid',
    name: 'Gatilho 6 - Quitação de Saldo & Finalização',
    trigger_event: 'shipment.balance_paid',
    description: 'Disparado quando o operador anexa o comprovante de saldo e avança para Finalizado.',
    body_text: 'Tudo certo, {{nome_motorista}}! Viagem concluída com sucesso! 🏁🎉\n\nO pagamento do SALDO final do seu frete já foi creditado na sua conta cadastrada. O comprovante bancário segue em anexo.\n\nAgradecemos imensamente pela parceria, profissionalismo e dedicação durante todo o transporte. É um prazer rodar com você!\n\nAssim que estiver disponível para novos carregamentos, entre em contato com a nossa equipe de logística para conferirmos as melhores ofertas de frete para o seu retorno.\n\nAté a próxima e boa viagem! 🚛🤝',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Primeiro nome do motorista' },
      { tag: '{{valor_saldo}}', label: 'Valor Saldo', example: '1.850,00', description: 'Valor líquido quitado' }
    ],
    attachment_type: 'dynamic_voucher',
    default_filename: 'Comprovante_Saldo.pdf',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tpl_offer_created',
    name: 'Aviso de Oferta / Nova Carga',
    trigger_event: 'shipment.created',
    description: 'Mensagem enviada quando uma nova oportunidade de frete na rota é aberta.',
    body_text: '🚛 *Transcunha Logística - Oportunidade de Carga*\n\nOlá, *{{nome_motorista}}*! Temos uma nova carga disponível para você:\n\n📍 *Origem:* {{origem}}\n🎯 *Destino:* {{destino}}\n📦 *Mercadoria:* {{mercadoria}}\n⚖️ *Peso:* {{peso}}\n💰 *Valor do Frete:* R$ {{valor_frete}}\n\nInteressado? Responda a esta mensagem para confirmar!',
    available_tags: [
      { tag: '{{nome_motorista}}', label: 'Nome do Motorista', example: 'Carlos', description: 'Nome do motorista' },
      { tag: '{{origem}}', label: 'Origem', example: 'Santos - SP', description: 'Origem' },
      { tag: '{{destino}}', label: 'Destino', example: 'Curitiba - PR', description: 'Destino' },
      { tag: '{{valor_frete}}', label: 'Valor Frete', example: '6.800,00', description: 'Valor líquido' }
    ],
    attachment_type: 'none',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }
];

/**
 * Interpola tags no formato {{variavel}} em um texto com base em um dicionário de dados
 */
export function interpolateTemplate(template: string, data: Record<string, string | number | undefined | null>): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    const val = data[key];
    if (val !== undefined && val !== null) {
      return String(val);
    }
    return match;
  });
}

/**
 * Higieniza o número de telefone removendo formatação e adicionando DDI 55 se necessário
 */
export function sanitizePhoneNumber(phone: string): string {
  if (!phone) return '';
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 10 || cleaned.length === 11) {
    cleaned = '55' + cleaned;
  }
  return cleaned;
}

/**
 * Formata número para exibição legível +55 (11) 99999-9999
 */
export function formatDisplayPhone(phone: string): string {
  const cleaned = sanitizePhoneNumber(phone);
  if (cleaned.startsWith('55') && cleaned.length >= 12) {
    const ddd = cleaned.substring(2, 4);
    const num = cleaned.substring(4);
    if (num.length === 9) {
      return `+55 (${ddd}) ${num.substring(0, 5)}-${num.substring(5)}`;
    }
    return `+55 (${ddd}) ${num.substring(0, 4)}-${num.substring(4)}`;
  }
  return phone;
}

/**
 * Compara dois números de telefone considerando o 9º dígito móvel do Brasil
 */
export function arePhoneNumbersEqual(phone1?: string | null, phone2?: string | null): boolean {
  if (!phone1 || !phone2) return false;
  const s1 = sanitizePhoneNumber(phone1.replace(/@.+$/, ''));
  const s2 = sanitizePhoneNumber(phone2.replace(/@.+$/, ''));
  if (s1 === s2) return true;

  if (s1.startsWith('55') && s2.startsWith('55')) {
    const ddd1 = s1.substring(2, 4);
    const ddd2 = s2.substring(2, 4);
    if (ddd1 === ddd2) {
      const num1 = s1.substring(4);
      const num2 = s2.substring(4);
      const norm1 = num1.length === 9 && num1.startsWith('9') ? num1.substring(1) : num1;
      const norm2 = num2.length === 9 && num2.startsWith('9') ? num2.substring(1) : num2;
      if (norm1 === norm2) return true;
    }
  }

  if (s1.length >= 8 && s2.length >= 8 && s1.slice(-8) === s2.slice(-8)) {
    return true;
  }

  return false;
}

/**
 * Gera todas as variações possíveis de JID para um número de telefone brasileiro
 */
export function getPossibleJids(phoneNumber: string): string[] {
  if (!phoneNumber) return [];
  const clean = sanitizePhoneNumber(phoneNumber.replace(/@.+$/, ''));
  const jids = new Set<string>();

  if (phoneNumber.includes('@')) {
    jids.add(phoneNumber);
  }

  if (clean) {
    jids.add(`${clean}@s.whatsapp.net`);
    jids.add(`${clean}@g.us`);
    jids.add(`${clean}@lid`);

    // Variação brasileira de 9º dígito: 55 + DDD + 9XXXX-XXXX <-> 55 + DDD + XXXX-XXXX
    if (clean.startsWith('55') && clean.length === 13) {
      const withoutNine = clean.substring(0, 4) + clean.substring(5);
      jids.add(`${withoutNine}@s.whatsapp.net`);
      jids.add(`${withoutNine}@lid`);
    } else if (clean.startsWith('55') && clean.length === 12) {
      const withNine = clean.substring(0, 4) + '9' + clean.substring(4);
      jids.add(`${withNine}@s.whatsapp.net`);
      jids.add(`${withNine}@lid`);
    }
  }

  return Array.from(jids);
}

/**
 * Executa requisições HTTP para a Evolution API v2 através do proxy seguro (/api/whatsapp/proxy).
 *
 * - Funciona em produção (Vercel Serverless) e em desenvolvimento (middleware Vite) sem CORS.
 * - Suporta qualquer servidor configurado (Oracle Cloud Always Free, VPS, domínio próprio)
 *   ou variáveis de ambiente EVOLUTION_API_URL / EVOLUTION_API_KEY na Vercel.
 */
async function fetchEvolution(
  endpoint: string,
  options: RequestInit = {},
  overrideConfig?: WhatsAppGatewayConfig,
  hasRetriedAuth: boolean = false
): Promise<Response> {
  let cfg = overrideConfig || getGatewayConfig();
  if (!overrideConfig && (!cfg.url || !cfg.apiKey)) {
    cfg = await hydrateGatewayConfigFromCloud();
  }
  const cleanUrl = (cfg.url || '').trim().replace(/\/+$/, '');
  const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;

  const proxyHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-wa-endpoint': normalizedEndpoint,
    ...(cleanUrl ? { 'x-wa-target': cleanUrl } : {}),
    ...(cfg.apiKey ? { apikey: cfg.apiKey } : {}),
    ...((options.headers as Record<string, string>) || {})
  };

  // 1. Tenta sempre via proxy serverless (/api/whatsapp/proxy) — sem CORS e suporta env do servidor
  const proxyController = new AbortController();
  const proxyTimeout = setTimeout(() => proxyController.abort(), 25000);
  try {
    const proxyRes = await fetch('/api/whatsapp/proxy', {
      ...options,
      headers: proxyHeaders,
      signal: options.signal || proxyController.signal
    });
    clearTimeout(proxyTimeout);

    // Se recebeu 401/403 e não era um teste manual explícito, recarrega a chave mais recente da nuvem e tenta 1 vez
    if ((proxyRes.status === 401 || proxyRes.status === 403) && !overrideConfig && !hasRetriedAuth) {
      const freshCloudCfg = await hydrateGatewayConfigFromCloud(true);
      if (freshCloudCfg.url && freshCloudCfg.apiKey && (freshCloudCfg.apiKey !== cfg.apiKey || freshCloudCfg.url !== cfg.url)) {
        return fetchEvolution(endpoint, options, undefined, true);
      }
    }

    // Se o proxy respondeu normalmente (mesmo 400/401/404 da Evolution API), retorna a resposta real
    if (proxyRes.status !== 404 || !cleanUrl) {
      return proxyRes;
    }
    // Se 404 pode ser da própria Evolution API (ex.: instância ainda não criada), checa se veio JSON da Evolution
    const ct = proxyRes.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      return proxyRes;
    }
  } catch (err) {
    clearTimeout(proxyTimeout);
    console.warn(`[WhatsApp Proxy] Falha no proxy /api/whatsapp/proxy para ${normalizedEndpoint}:`, err);
  }

  // 2. Fallback direto apenas se houver URL explícita configurada
  if (!cleanUrl) {
    throw new Error('Servidor Evolution API não configurado. Informe a URL do servidor Gateway ou defina EVOLUTION_API_URL na Vercel.');
  }

  const directController = new AbortController();
  const directTimeout = setTimeout(() => directController.abort(), 25000);
  try {
    const directRes = await fetch(`${cleanUrl}${normalizedEndpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.apiKey ? { apikey: cfg.apiKey } : {}),
        ...((options.headers as Record<string, string>) || {})
      },
      signal: options.signal || directController.signal
    });
    clearTimeout(directTimeout);
    return directRes;
  } catch (err) {
    clearTimeout(directTimeout);
    throw err;
  }
}

/**
 * Detecta o MIME real pelos magic bytes do Blob (corrige comprovantes PIX/TED salvos com extensão errada)
 */
async function detectMimeFromBlob(blob: Blob, fallbackMime: string): Promise<string> {
  if (blob.type && blob.type !== 'application/octet-stream' && blob.type !== 'binary/octet-stream') {
    return blob.type.split(';')[0].trim().toLowerCase();
  }
  try {
    const headerBuf = await blob.slice(0, 12).arrayBuffer();
    const b = new Uint8Array(headerBuf);
    // %PDF
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
    // PNG: 89 50 4E 47
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
    // JPEG: FF D8 FF
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    // WEBP: RIFF....WEBP
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
      return 'image/webp';
    }
  } catch { /* ignore */ }
  return fallbackMime;
}

function resolveMediatypeFromMime(mime: string, fallback: 'document' | 'image' | 'video' | 'audio'): 'document' | 'image' | 'video' | 'audio' {
  const m = (mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf' || m.startsWith('application/') || m.startsWith('text/')) return 'document';
  return fallback;
}

function adjustFilenameExtensionForMime(filename: string | undefined, mime: string): string {
  const base = (filename || 'comprovante').trim() || 'comprovante';
  const m = (mime || '').toLowerCase();
  const desiredExt =
    m === 'application/pdf' ? 'pdf' :
    m === 'image/jpeg' || m === 'image/jpg' ? 'jpg' :
    m === 'image/png' ? 'png' :
    m === 'image/webp' ? 'webp' :
    '';
  if (!desiredExt) return base;
  const withoutExt = base.replace(/\.[a-z0-9]{2,5}$/i, '');
  return `${withoutExt}.${desiredExt}`;
}

async function blobToRawBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const resStr = String(reader.result || '');
      resolve(resStr.replace(/^data:[^;]+;base64,/i, ''));
    };
    reader.onerror = () => reject(new Error('Falha ao converter arquivo para base64'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Converte anexo (blob:/data:/URL pública do Supabase Storage) para formato 100% compatível
 * com /message/sendMedia da Evolution API v2 (prioriza Base64 com MIME real para arquivos até 3 MB
 * e mantém URL pública como fallback).
 */
async function prepareMediaForEvolution(
  mediaUrl: string,
  filename?: string
): Promise<{
  media: string;
  fallbackUrl?: string;
  mediatype: 'document' | 'image' | 'video' | 'audio';
  mimetype: string;
  fileName: string;
}> {
  const lowerName = (filename || mediaUrl || '').toLowerCase();
  const isImage = mediaUrl.startsWith('data:image') || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(lowerName);
  const isVideo = mediaUrl.startsWith('data:video') || /\.(mp4|mov|webm)(\?|$)/i.test(lowerName);
  const isAudio = mediaUrl.startsWith('data:audio') || /\.(mp3|ogg|wav|m4a|aac)(\?|$)/i.test(lowerName);

  let mediatype: 'document' | 'image' | 'video' | 'audio' = isImage
    ? 'image'
    : isVideo
      ? 'video'
      : isAudio
        ? 'audio'
        : 'document';

  let mimetype = isImage
    ? (/\.jpe?g(\?|$)/i.test(lowerName) ? 'image/jpeg' : /\.webp(\?|$)/i.test(lowerName) ? 'image/webp' : 'image/png')
    : isVideo
      ? 'video/mp4'
      : isAudio
        ? 'audio/ogg'
        : 'application/pdf';

  if (mediaUrl.startsWith('data:')) {
    const mimeMatch = mediaUrl.match(/^data:([^;]+);base64,/i);
    if (mimeMatch?.[1]) {
      mimetype = mimeMatch[1].toLowerCase();
      mediatype = resolveMediatypeFromMime(mimetype, mediatype);
    }
    const base64Only = mediaUrl.replace(/^data:[^;]+;base64,/i, '');
    return {
      media: base64Only,
      mediatype,
      mimetype,
      fileName: adjustFilenameExtensionForMime(filename, mimetype),
    };
  }

  if ((mediaUrl.startsWith('blob:') || mediaUrl.startsWith('http://') || mediaUrl.startsWith('https://')) && typeof fetch === 'function') {
    const safeUrl = mediaUrl.startsWith('http') ? encodeURI(decodeURI(mediaUrl)) : mediaUrl;
    try {
      const resp = await fetch(safeUrl);
      if (resp.ok) {
        const blob = await resp.blob();
        mimetype = await detectMimeFromBlob(blob, mimetype);
        mediatype = resolveMediatypeFromMime(mimetype, mediatype);
        const resolvedName = adjustFilenameExtensionForMime(filename, mimetype);

        // Converte para Base64 puro quando <= 3 MB (evita falha de download remoto no gateway e respeita limite da Vercel)
        if (blob.size > 0 && blob.size <= 3 * 1024 * 1024) {
          const base64Only = await blobToRawBase64(blob);
          return {
            media: base64Only,
            fallbackUrl: mediaUrl.startsWith('http') ? safeUrl : undefined,
            mediatype,
            mimetype,
            fileName: resolvedName,
          };
        }

        if (mediaUrl.startsWith('blob:')) {
          const base64Only = await blobToRawBase64(blob);
          return { media: base64Only, mediatype, mimetype, fileName: resolvedName };
        }

        return { media: safeUrl, mediatype, mimetype, fileName: resolvedName };
      }
    } catch (fetchErr) {
      console.warn('[WhatsApp Media] Não foi possível baixar arquivo no navegador para Base64, usando URL direta:', fetchErr);
    }
  }

  return {
    media: mediaUrl,
    mediatype,
    mimetype,
    fileName: adjustFilenameExtensionForMime(filename, mimetype),
  };
}

/**
 * Registra automaticamente o webhook do Transcunha na instância da Evolution API (quando em HTTPS)
 */
export async function configureInstanceWebhook(overrideWebhookUrl?: string): Promise<boolean> {
  const cfg = getGatewayConfig();
  const targetWebhookUrl = (
    overrideWebhookUrl ||
    (typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? `${window.location.origin}/api/whatsapp/webhook`
      : '')
  ).trim();

  if (!targetWebhookUrl) return false;

  try {
    const res = await fetchEvolution(`/webhook/set/${cfg.instanceName}`, {
      method: 'POST',
      body: JSON.stringify({
        webhook: {
          enabled: true,
          url: targetWebhookUrl,
          webhookByEvents: false,
          webhookBase64: false,
          events: [
            'QRCODE_UPDATED',
            'CONNECTION_UPDATE',
            'MESSAGES_UPSERT',
            'MESSAGES_UPDATE',
            'SEND_MESSAGE'
          ]
        }
      })
    }, cfg);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Testa a conexão REAL e a validade da Chave de API com o servidor Gateway
 */
export async function testGatewayHealth(config?: WhatsAppGatewayConfig): Promise<{ success: boolean; message: string; version?: string; authFailed?: boolean }> {
  const cfg = config || (await ensureGatewayConfig());

  try {
    // 1. Verifica se o servidor HTTP está online
    const res = await fetchEvolution('/', { method: 'GET' }, config);

    if (res.status === 401 || res.status === 403) {
      return {
        success: false,
        authFailed: true,
        message: 'Chave de API (AUTHENTICATION_API_KEY) recusada pelo servidor (HTTP 401).'
      };
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return {
        success: false,
        message: errData?.error || `Servidor retornou HTTP ${res.status}: ${res.statusText}`
      };
    }

    const data = await res.json().catch(() => ({}));
    const version = data?.version || data?.manager?.version || 'v2';

    // 2. Valida de verdade a AUTHENTICATION_API_KEY em um endpoint protegido
    const authRes = await fetchEvolution(
      `/instance/connectionState/${cfg.instanceName || 'transcunha_principal'}`,
      { method: 'GET' },
      config
    ).catch(() => null);

    if (authRes && (authRes.status === 401 || authRes.status === 403)) {
      return {
        success: false,
        authFailed: true,
        version,
        message: 'Servidor online, mas a Chave de API (AUTHENTICATION_API_KEY) é inválida (HTTP 401). Confira a chave configurada na Render.'
      };
    }

    // 3. Se validou com sucesso (200/404 autenticado) e o dispositivo tem URL + API Key locais, garante sincronização na nuvem
    if (authRes && authRes.status !== 401 && authRes.status !== 403 && !config && cfg.url && cfg.apiKey) {
      void autoHealCloudGatewayConfigIfNeeded(cfg);
    }

    return {
      success: true,
      message: `Servidor Gateway online e chave autenticada (${version})!`,
      version
    };
  } catch (err: any) {
    return {
      success: false,
      message: cfg.url
        ? `Não foi possível acessar ${cfg.url}. Verifique se o servidor Gateway está online.`
        : 'Servidor Gateway ainda não configurado. Informe a URL e a API Key do servidor.'
    };
  }
}

/**
 * Busca detalhes reais (número conectado, nome do perfil e foto) da instância na Evolution API
 */
async function fetchInstanceDetailsFromEvolution(cfg: WhatsAppGatewayConfig): Promise<{ phone?: string; profileName?: string; profilePicUrl?: string }> {
  try {
    const infoRes = await fetchEvolution(`/instance/fetchInstances?instanceName=${encodeURIComponent(cfg.instanceName)}`, {
      method: 'GET'
    }, cfg).catch(() => null);

    if (!infoRes || !infoRes.ok) return {};
    const infoData = await infoRes.json().catch(() => null);
    if (!infoData) return {};

    const list = Array.isArray(infoData) ? infoData : [infoData];
    const target = list.find((item: any) =>
      item?.name === cfg.instanceName ||
      item?.instance?.instanceName === cfg.instanceName
    ) || list[0];

    if (!target) return {};
    const instObj = target.instance || target;

    const rawOwner = instObj.ownerJid || instObj.owner || instObj.number || target.ownerJid || target.number || '';
    const phone = rawOwner ? sanitizePhoneNumber(String(rawOwner).replace(/@.+$/, '')) : undefined;
    const profileName = instObj.profileName || target.profileName || undefined;
    const profilePicUrl = instObj.profilePicUrl || target.profilePicUrl || undefined;

    return {
      phone: phone && phone.length >= 10 ? phone : undefined,
      profileName,
      profilePicUrl
    };
  } catch {
    return {};
  }
}

/**
 * Gera o QR Code oficial criptografado na Evolution API v2 para conectar qualquer WhatsApp
 */
export async function fetchRealGatewayQRCode(forceNew: boolean = false): Promise<{ qrCode: string; instance: WhatsAppInstance; isRealGateway: boolean; warning?: string }> {
  const cfg = await ensureGatewayConfig();
  const current = await getWhatsAppInstance();

  try {
    // 1. Se não for reset forçado, primeiro verifica se já está conectado de verdade
    if (!forceNew) {
      const stateCheck = await checkGatewayConnectionStatus();
      if (stateCheck.status === 'connected') {
        const updated: WhatsAppInstance = {
          ...current,
          name: stateCheck.profileName || current.name,
          profile_name: stateCheck.profileName || current.profile_name,
          profile_pic_url: stateCheck.profilePicUrl || current.profile_pic_url,
          gateway_url: cfg.url || current.gateway_url,
          instance_key: cfg.instanceName,
          status: 'connected',
          phone_number: stateCheck.phone || current.phone_number,
          qr_code_base64: undefined,
          connection_error: undefined,
          battery_level: 100,
          is_plugged: true,
          last_heartbeat_at: new Date().toISOString(),
          last_connected_at: current.last_connected_at || new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        await saveWhatsAppInstance(updated);
        return { qrCode: '', instance: updated, isRealGateway: true };
      }
    } else if (current.status === 'connected') {
      try {
        await fetchEvolution(`/instance/logout/${cfg.instanceName}`, { method: 'DELETE' }, cfg);
      } catch { /* ignore */ }
      await new Promise(r => setTimeout(r, 700));
    }

    // 2. Loop de tentativas (até 4 tentativas) para criar instância (se 404) e obter o QR Code real
    let qrCodeString = '';
    let isConnected = false;
    let connectedPhone = '';
    let profileName = '';
    let profilePicUrl = '';

    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const qrDataRes = await fetchEvolution(`/instance/connect/${cfg.instanceName}`, {
          method: 'GET'
        }).catch(() => null);

        if (qrDataRes && (qrDataRes.status === 401 || qrDataRes.status === 403)) {
          const updated: WhatsAppInstance = {
            ...current,
            instance_key: cfg.instanceName,
            status: 'disconnected',
            connection_error: 'API Key inválida (HTTP 401). Verifique a chave em Servidor Gateway.',
            updated_at: new Date().toISOString()
          };
          await saveWhatsAppInstance(updated);
          return {
            qrCode: '',
            instance: updated,
            isRealGateway: false,
            warning: 'Chave de API inválida (HTTP 401). Confira o AUTHENTICATION_API_KEY em Servidor Gateway e clique em Salvar & Conectar.'
          };
        }

        // Instância ainda não existe na Evolution API -> cria agora
        if (!qrDataRes || qrDataRes.status === 404) {
          const createRes = await fetchEvolution('/instance/create', {
            method: 'POST',
            body: JSON.stringify({
              instanceName: cfg.instanceName,
              qrcode: true,
              integration: 'WHATSAPP-BAILEYS',
              rejectCall: false,
              groupsIgnore: false,
              alwaysOnline: false,
              readMessages: false,
              readStatus: false,
              syncFullHistory: false
            })
          }, cfg).catch(() => null);

          if (createRes && createRes.ok) {
            const createData = await createRes.json().catch(() => ({}));
            configureInstanceWebhook().catch(() => null);
            const rawQr = createData?.qrcode?.base64 || createData?.base64 || createData?.qrcode?.code || createData?.code;
            if (rawQr) {
              qrCodeString = rawQr;
              break;
            }
          }
          await new Promise(r => setTimeout(r, 900));
          continue;
        }

        if (qrDataRes.ok) {
          const qrData = await qrDataRes.json().catch(() => ({}));
          const state = qrData?.state || qrData?.instance?.state;

          if (state === 'open' || state === 'connected') {
            isConnected = true;
            const stateCheck = await checkGatewayConnectionStatus();
            connectedPhone = stateCheck.phone || current.phone_number || '';
            profileName = stateCheck.profileName || current.profile_name || current.name;
            profilePicUrl = stateCheck.profilePicUrl || '';
            break;
          }

          const rawQr = qrData?.base64 || qrData?.qrcode?.base64 || qrData?.code || qrData?.qrcode?.code;
          if (rawQr) {
            qrCodeString = rawQr;
            break;
          }
        }
      } catch (err) {
        console.warn(`[Evolution API] Tentativa ${attempt} falhou ao obter QR Code:`, err);
      }

      if (attempt < 4) {
        await new Promise(r => setTimeout(r, 1000));
      }
    }

    if (isConnected) {
      configureInstanceWebhook().catch(() => null);
      const updated: WhatsAppInstance = {
        ...current,
        name: profileName || current.name,
        profile_name: profileName || current.profile_name,
        profile_pic_url: profilePicUrl || current.profile_pic_url,
        gateway_url: cfg.url || current.gateway_url,
        instance_key: cfg.instanceName,
        status: 'connected',
        phone_number: connectedPhone || current.phone_number,
        qr_code_base64: undefined,
        connection_error: undefined,
        battery_level: 100,
        is_plugged: true,
        last_heartbeat_at: new Date().toISOString(),
        last_connected_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      await saveWhatsAppInstance(updated);
      return { qrCode: '', instance: updated, isRealGateway: true };
    }

    if (qrCodeString) {
      if (!qrCodeString.startsWith('data:image')) {
        if (qrCodeString.startsWith('iVBORw0KGgo') || qrCodeString.startsWith('/9j/')) {
          qrCodeString = `data:image/png;base64,${qrCodeString}`;
        } else {
          qrCodeString = await QRCode.toDataURL(qrCodeString);
        }
      }

      configureInstanceWebhook().catch(() => null);
      const updated: WhatsAppInstance = {
        ...current,
        instance_key: cfg.instanceName,
        gateway_url: cfg.url || current.gateway_url,
        status: 'qrcode',
        phone_number: undefined,
        qr_code_base64: qrCodeString,
        connection_error: undefined,
        last_heartbeat_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };

      await saveWhatsAppInstance(updated);
      return { qrCode: qrCodeString, instance: updated, isRealGateway: true };
    }
  } catch (err) {
    console.warn('[Evolution API] Erro ao obter QR Code:', err);
  }

  const finalCheck = await checkGatewayConnectionStatus();
  if (finalCheck.status === 'connected') {
    const updated: WhatsAppInstance = {
      ...current,
      name: finalCheck.profileName || current.name,
      profile_name: finalCheck.profileName || current.profile_name,
      profile_pic_url: finalCheck.profilePicUrl || current.profile_pic_url,
      gateway_url: cfg.url || current.gateway_url,
      instance_key: cfg.instanceName,
      status: 'connected',
      phone_number: finalCheck.phone || current.phone_number,
      qr_code_base64: undefined,
      connection_error: undefined,
      last_heartbeat_at: new Date().toISOString(),
      last_connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    await saveWhatsAppInstance(updated);
    return { qrCode: '', instance: updated, isRealGateway: true };
  }

  const warnText = cfg.url
    ? `Não foi possível gerar o QR Code no servidor (${cfg.url}). Verifique se a Evolution API está online na Oracle Cloud.`
    : 'Configure primeiro a URL e a API Key do servidor Evolution API (Oracle Cloud) em "Configurar Servidor".';

  const updated: WhatsAppInstance = {
    ...current,
    instance_key: cfg.instanceName || 'transcunha_principal',
    status: 'disconnected',
    phone_number: undefined,
    qr_code_base64: undefined,
    connection_error: warnText,
    updated_at: new Date().toISOString()
  };

  await saveWhatsAppInstance(updated);
  return {
    qrCode: '',
    instance: updated,
    isRealGateway: false,
    warning: warnText
  };
}

/**
 * Consulta o status REAL da conexão e o número pareado na Evolution API v2
 */
export async function checkGatewayConnectionStatus(): Promise<{
  status: 'connected' | 'connecting' | 'qrcode' | 'disconnected';
  phone?: string;
  profileName?: string;
  profilePicUrl?: string;
  battery?: number;
  reachable?: boolean;
}> {
  const cfg = await ensureGatewayConfig();
  try {
    const res = await fetchEvolution(`/instance/connectionState/${cfg.instanceName}`, {
      method: 'GET'
    }).catch(() => null);

    if (!res) {
      return { status: 'disconnected', reachable: false };
    }

    if (!res.ok) {
      return { status: 'disconnected', reachable: res.status !== 502 && res.status !== 504 };
    }

    const activeCfg = getGatewayConfig();
    if (activeCfg.url && activeCfg.apiKey) {
      void autoHealCloudGatewayConfigIfNeeded(activeCfg);
    }

    const data = await res.json().catch(() => ({}));
    const rawState = String(data?.instance?.state || data?.state || 'disconnected').toLowerCase();

    if (rawState === 'open' || rawState === 'connected') {
      const details = await fetchInstanceDetailsFromEvolution(activeCfg);
      return {
        status: 'connected',
        phone: details.phone,
        profileName: details.profileName,
        profilePicUrl: details.profilePicUrl,
        battery: 100,
        reachable: true
      };
    }

    if (rawState === 'connecting') {
      return { status: 'connecting', reachable: true };
    }

    if (rawState === 'qrcode') {
      return { status: 'qrcode', reachable: true };
    }

    return { status: 'disconnected', reachable: true };
  } catch {
    return { status: 'disconnected', reachable: false };
  }
}

/**
 * Sincroniza o estado REAL da sessão entre Evolution API v2 e Supabase (sem mascarar desconexões)
 */
export async function syncWhatsAppInstanceFromGateway(): Promise<WhatsAppInstance> {
  const cfg = await ensureGatewayConfig();
  const current = await getWhatsAppInstance();
  const nowIso = new Date().toISOString();

  try {
    const check = await checkGatewayConnectionStatus();

    if (!check.reachable) {
      const updated: WhatsAppInstance = {
        ...current,
        connection_error: cfg.url
          ? `Servidor Evolution API (${cfg.url}) inacessível no momento.`
          : 'Servidor Evolution API ainda não configurado.',
        updated_at: nowIso
      };
      return await saveWhatsAppInstance(updated);
    }

    if (check.status === 'connected') {
      const updated: WhatsAppInstance = {
        ...current,
        name: check.profileName || current.name || 'WhatsApp Principal Transcunha',
        profile_name: check.profileName || current.profile_name,
        profile_pic_url: check.profilePicUrl || current.profile_pic_url,
        gateway_url: cfg.url || current.gateway_url,
        phone_number: check.phone || current.phone_number,
        instance_key: cfg.instanceName,
        status: 'connected',
        qr_code_base64: undefined,
        connection_error: undefined,
        battery_level: 100,
        is_plugged: true,
        last_heartbeat_at: nowIso,
        last_connected_at: current.last_connected_at || nowIso,
        updated_at: nowIso
      };
      return await saveWhatsAppInstance(updated);
    }

    if (check.status === 'connecting') {
      // Se já estamos exibindo um QR Code aguardando leitura, NÃO sobrescreve para 'connecting' nem esconde o QR
      if (current.status === 'qrcode' && current.qr_code_base64) {
        return current;
      }
      const updated: WhatsAppInstance = {
        ...current,
        instance_key: cfg.instanceName,
        status: 'connecting',
        connection_error: 'Reconectando sessão do WhatsApp...',
        last_heartbeat_at: nowIso,
        updated_at: nowIso
      };
      return await saveWhatsAppInstance(updated);
    }

    if (check.status === 'qrcode') {
      const updated: WhatsAppInstance = {
        ...current,
        instance_key: cfg.instanceName,
        status: 'qrcode',
        connection_error: undefined,
        last_heartbeat_at: nowIso,
        updated_at: nowIso
      };
      return await saveWhatsAppInstance(updated);
    }

    // Estado real = disconnected (ex.: desconectou no celular ou sessão expirada)
    const updated: WhatsAppInstance = {
      ...current,
      instance_key: cfg.instanceName,
      status: 'disconnected',
      qr_code_base64: undefined,
      last_disconnected_at: current.status === 'connected' ? nowIso : current.last_disconnected_at,
      last_heartbeat_at: nowIso,
      connection_error: 'WhatsApp desconectado. Escaneie o QR Code ou use o Código de Pareamento para conectar.',
      updated_at: nowIso
    };
    return await saveWhatsAppInstance(updated);
  } catch (err) {
    console.warn('[Evolution API] Falha ao sincronizar estado da instância:', err);
    return current;
  }
}

// =========================================================================
// MÉTODOS DE INSTÂNCIA & CONEXÃO WHATSAPP
// =========================================================================

export async function getWhatsAppInstance(): Promise<WhatsAppInstance> {
  const cfg = getGatewayConfig();
  const local = localStorage.getItem(STORAGE_INSTANCE_KEY);
  let localParsed: any = null;
  if (local) {
    try {
      localParsed = JSON.parse(local);
      // Se o cache for de uma instância diferente (ex: legado transcunha_matriz), invalida
      if (localParsed?.instance_key && localParsed.instance_key !== cfg.instanceName) {
        localParsed = null;
        localStorage.removeItem(STORAGE_INSTANCE_KEY);
      }
    } catch { /* ignore */ }
  }

  try {
    const { data, error } = await supabase
      .from('whatsapp_instances')
      .select('*')
      .eq('instance_key', cfg.instanceName)
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      const merged: WhatsAppInstance = {
        ...data,
        always_online_mode: localParsed?.always_online_mode ?? true
      };
      localStorage.setItem(STORAGE_INSTANCE_KEY, JSON.stringify(merged));
      return merged;
    }
  } catch (err) {
    console.warn('Tabela whatsapp_instances não acessível no Supabase, usando armazenamento local:', err);
  }

  // Fallback LocalStorage (somente se for da instância configurada)
  if (localParsed && localParsed.id && localParsed.instance_key === cfg.instanceName) {
    return localParsed as WhatsAppInstance;
  }

  const defaultInstance: WhatsAppInstance = {
    id: '30a60d31-18b2-44db-a31f-ee97f599023a',
    name: 'Transcunha Transporte',
    instance_key: cfg.instanceName,
    status: 'disconnected',
    phone_number: undefined,
    qr_code_base64: undefined,
    battery_level: 100,
    is_plugged: true,
    always_online_mode: true,
    api_token: '5a3deafd8aedc279c2aff7ff40c17b508d36fb18d108c6c332d7ff224ec205cd',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  localStorage.setItem(STORAGE_INSTANCE_KEY, JSON.stringify(defaultInstance));
  return defaultInstance;
}

// =========================================================================
// REALTIME HUB & BROADCAST DO WHATSAPP (SINCRONIZAÇÃO INSTANTÂNEA MULTI-USUÁRIOS)
// =========================================================================

const WA_REALTIME_CHANNEL_NAME = 'transcunha_whatsapp_realtime_hub';
let waRealtimeChannelInstance: ReturnType<typeof supabase.channel> | null = null;
const waRealtimeSubscribers = new Set<WhatsAppRealtimeEventHandler>();

function notifyLocalSubscribers(event: string, payload: any) {
  waRealtimeSubscribers.forEach(handler => {
    try {
      handler(event, payload);
    } catch (err) {
      console.error('[WhatsApp Realtime Handler Error]', err);
    }
  });
}

function initWARealtimeChannel(): ReturnType<typeof supabase.channel> {
  if (!waRealtimeChannelInstance) {
    const channel = supabase.channel(WA_REALTIME_CHANNEL_NAME, {
      config: { broadcast: { self: false } }
    });

    // 1. Escuta broadcasts do Supabase Channel
    channel.on('broadcast', { event: '*' }, (data: any) => {
      if (data && data.event) {
        notifyLocalSubscribers(data.event, data.payload);
      }
    });

    // 2. Escuta mudanças direto no banco (Postgres Changes) na fila de mensagens
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'whatsapp_messages_queue' },
      (payload: any) => {
        if (payload.eventType === 'INSERT' && payload.new) {
          const row = payload.new;
          const cleanPhone = sanitizePhoneNumber(row.recipient_phone || '');
          if (cleanPhone) {
            const chatMsg: WhatsAppChatMessage = {
              id: row.id,
              remote_jid: `${cleanPhone}@s.whatsapp.net`,
              from_me: true,
              text: row.rendered_body || row.message_body || '',
              media_url: row.media_url,
              media_type: row.message_type,
              media_filename: row.media_filename,
              timestamp: row.sent_at || row.created_at || new Date().toISOString(),
              status: row.status || 'sent',
              sender_name: row.recipient_name || 'Transcunha Logística'
            };
            notifyLocalSubscribers('chat_message_sent', { message: chatMsg });
          }
        }
      }
    );

    // 3. Escuta mudanças na tabela de instâncias do Supabase
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'whatsapp_instances' },
      (payload: any) => {
        if (payload.new) {
          if (payload.new.instance_key === GATEWAY_CONFIG_INSTANCE_KEY) {
            notifyLocalSubscribers('gateway_config_updated', {});
          } else {
            notifyLocalSubscribers('instance_status_changed', { instance: payload.new });
          }
        }
      }
    );

    // Conecta o canal somente APÓS registrar todos os ouvintes (.on)
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        console.log('[WhatsApp Realtime Hub] Conectado com sucesso ao canal central.');
      }
    });

    waRealtimeChannelInstance = channel;
  }
  return waRealtimeChannelInstance;
}

/**
 * Emite um evento em tempo real via Supabase Broadcast para todos os clientes conectados
 * e simultaneamente dispara um CustomEvent para as abas/janelas do navegador local.
 */
export async function broadcastWhatsAppEvent(event: string, payload: any): Promise<void> {
  try {
    const channel = initWARealtimeChannel();
    await channel.send({
      type: 'broadcast',
      event,
      payload
    });
  } catch (err) {
    console.warn('[WhatsApp Realtime] Erro ao transmitir broadcast:', err);
  }

  // Notifica também os inscritos locais na mesma aba
  notifyLocalSubscribers(event, payload);

  // Notifica outras abas e componentes da mesma instância de navegador
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('transcunha:whatsapp_realtime', {
        detail: { event, payload }
      }));
    } catch { /* ignore */ }
  }
}

export type WhatsAppRealtimeEventHandler = (event: string, payload: any) => void;

/**
 * Inscreve um ouvinte para todas as alterações em tempo real do Chat de WhatsApp:
 * - Broadcasts de mensagens enviadas por outros operadores/admin
 * - Criação e exclusão de conversas
 * - Alterações de conexão da instância (conectar/desconectar/QR code)
 * - Sincronização em massa de histórico
 * - Postgres Changes na fila de mensagens e instâncias do Supabase
 */
export function subscribeToWhatsAppRealtime(handler: WhatsAppRealtimeEventHandler): () => void {
  initWARealtimeChannel();
  waRealtimeSubscribers.add(handler);

  // Escuta eventos locais adicionais da janela
  const handleLocalEvent = (e: any) => {
    const detail = e.detail;
    if (detail && detail.event) {
      handler(detail.event, detail.payload);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('transcunha:whatsapp_realtime', handleLocalEvent);
  }

  return () => {
    waRealtimeSubscribers.delete(handler);
    if (typeof window !== 'undefined') {
      window.removeEventListener('transcunha:whatsapp_realtime', handleLocalEvent);
    }
  };
}

export async function saveWhatsAppInstance(instance: WhatsAppInstance): Promise<WhatsAppInstance> {
  const cfg = getGatewayConfig();
  const dbPayload = {
    id: isValidUuid(instance.id) ? instance.id : '30a60d31-18b2-44db-a31f-ee97f599023a',
    name: instance.name || 'WhatsApp Principal Transcunha',
    instance_key: instance.instance_key || cfg.instanceName || 'transcunha_principal',
    phone_number: instance.phone_number || null,
    profile_name: instance.profile_name || null,
    profile_pic_url: instance.profile_pic_url || null,
    gateway_url: instance.gateway_url || cfg.url || null,
    status: instance.status || 'disconnected',
    qr_code_base64: instance.qr_code_base64 || null,
    battery_level: instance.battery_level ?? 100,
    is_plugged: Boolean(instance.is_plugged),
    api_token: instance.api_token || 'managed_by_server',
    webhook_url: instance.webhook_url || null,
    last_connected_at: instance.last_connected_at || null,
    last_disconnected_at: instance.last_disconnected_at || null,
    last_heartbeat_at: instance.last_heartbeat_at || new Date().toISOString(),
    connection_error: instance.connection_error || null,
    auto_reconnect: instance.auto_reconnect ?? true,
    updated_at: new Date().toISOString()
  };

  const fullInstance: WhatsAppInstance = {
    ...instance,
    ...dbPayload,
    phone_number: instance.phone_number || dbPayload.phone_number || undefined,
    profile_name: instance.profile_name || dbPayload.profile_name || undefined,
    profile_pic_url: instance.profile_pic_url || dbPayload.profile_pic_url || undefined,
    gateway_url: instance.gateway_url || dbPayload.gateway_url || undefined,
    qr_code_base64: instance.qr_code_base64 || dbPayload.qr_code_base64 || undefined,
    webhook_url: instance.webhook_url || dbPayload.webhook_url || undefined,
    last_connected_at: instance.last_connected_at || dbPayload.last_connected_at || undefined,
    last_disconnected_at: instance.last_disconnected_at || dbPayload.last_disconnected_at || undefined,
    last_heartbeat_at: instance.last_heartbeat_at || dbPayload.last_heartbeat_at || undefined,
    connection_error: instance.connection_error || dbPayload.connection_error || undefined,
    auto_reconnect: dbPayload.auto_reconnect
  };

  try {
    let { data, error } = await supabase
      .from('whatsapp_instances')
      .upsert(dbPayload, { onConflict: 'instance_key' })
      .select()
      .maybeSingle();

    // Fallback automático caso a migration v2 (colunas extras) ainda não tenha sido aplicada no Supabase
    if (error && (error.code === 'PGRST204' || String(error.message || '').includes('schema cache'))) {
      const baseV1Payload = {
        id: dbPayload.id,
        name: dbPayload.name,
        instance_key: dbPayload.instance_key,
        phone_number: dbPayload.phone_number,
        status: dbPayload.status,
        qr_code_base64: dbPayload.qr_code_base64,
        battery_level: dbPayload.battery_level,
        is_plugged: dbPayload.is_plugged,
        api_token: dbPayload.api_token,
        webhook_url: dbPayload.webhook_url,
        last_connected_at: dbPayload.last_connected_at,
        last_disconnected_at: dbPayload.last_disconnected_at,
        updated_at: dbPayload.updated_at
      };
      const retry = await supabase
        .from('whatsapp_instances')
        .upsert(baseV1Payload, { onConflict: 'instance_key' })
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (!error && data) {
      const merged: WhatsAppInstance = {
        ...fullInstance,
        ...data
      };
      localStorage.setItem(STORAGE_INSTANCE_KEY, JSON.stringify(merged));
      broadcastWhatsAppEvent('instance_status_changed', { instance: merged });
      return merged;
    } else if (error) {
      console.warn('Erro ao salvar no Supabase whatsapp_instances:', error);
    }
  } catch (err) {
    console.warn('Erro ao salvar no Supabase, mantendo local:', err);
  }

  localStorage.setItem(STORAGE_INSTANCE_KEY, JSON.stringify(fullInstance));
  broadcastWhatsAppEvent('instance_status_changed', { instance: fullInstance });
  return fullInstance;
}

export async function generateNewQRCode(forceNew: boolean = true): Promise<{ qrCode: string; instance: WhatsAppInstance; isRealGateway: boolean; warning?: string }> {
  return fetchRealGatewayQRCode(forceNew);
}

export async function simulatePairingSuccess(phoneNumber: string): Promise<WhatsAppInstance> {
  const current = await getWhatsAppInstance();
  const updated: WhatsAppInstance = {
    ...current,
    status: 'connected',
    phone_number: sanitizePhoneNumber(phoneNumber),
    qr_code_base64: undefined,
    battery_level: 100,
    is_plugged: true,
    last_connected_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
  return saveWhatsAppInstance(updated);
}

/**
 * Limpa completamente todo o histórico de conversas e mensagens locais
 */
export function clearWhatsAppHistoryData(): void {
  try {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_CHATS_KEY);
      
      // Remove todas as chaves de mensagens de contatos
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (key.startsWith(STORAGE_CHAT_MSGS_KEY) || key.startsWith('transcunha_wa_chat_messages_local'))) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach(k => localStorage.removeItem(k));

      window.dispatchEvent(new CustomEvent('transcunha:whatsapp_disconnected'));
      window.dispatchEvent(new CustomEvent('transcunha:whatsapp_history_synced', {
        detail: { chatsCount: 0, messagesCount: 0 }
      }));
      broadcastWhatsAppEvent('chats_cleared', {});
    }
  } catch (err) {
    console.warn('Erro ao limpar histórico de WhatsApp:', err);
  }
}

export async function disconnectWhatsApp(): Promise<WhatsAppInstance> {
  const cfg = getGatewayConfig();
  try {
    await fetchEvolution(`/instance/logout/${cfg.instanceName}`, {
      method: 'DELETE'
    }).catch(() => null);

    await fetchEvolution(`/instance/delete/${cfg.instanceName}`, {
      method: 'DELETE'
    }).catch(() => null);
  } catch (err) {
    console.warn('[Evolution API] Erro ao desconectar:', err);
  }

  // Limpa completamente todo o histórico de mensagens e conversas locais
  clearWhatsAppHistoryData();

  const current = await getWhatsAppInstance();
  const updated: WhatsAppInstance = {
    ...current,
    status: 'disconnected',
    phone_number: undefined,
    qr_code_base64: undefined,
    last_disconnected_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
  return saveWhatsAppInstance(updated);
}

// =========================================================================
// MÉTODOS DE TEMPLATES & RÉGUAS
// =========================================================================

/**
 * Remove qualquer linha de "Contato no local" ou instrução solicitando ao motorista
 * entrar em contato com o responsável/local de coleta.
 */
export function sanitizeWhatsAppLocalContact(text: string): string {
  if (!text) return text;
  return String(text)
    .replace(/^[^\r\n]*contato\s+no\s+local[^\r\n]*(?:\r?\n)?/gim, '')
    .replace(
      /Por favor,\s*(?:fa[çc]a|entre\s+em)\s+contato\s+com\s+o\s+(?:respons[áa]vel\s+no\s+)?local[^.\r\n]*?(?:e\s+)?nos\s+mantenha\s+informados/gi,
      'Por favor, nos mantenha informados'
    )
    .replace(
      /Por favor,\s*(?:fa[çc]a|entre\s+em)\s+contato\s+com\s+o\s+(?:respons[áa]vel\s+no\s+)?local[^.\r\n]*\.?[ \t]*/gi,
      ''
    )
    .replace(
      /(?:fa[çc]a|entre\s+em)\s+contato\s+com\s+o\s+(?:respons[áa]vel\s+no\s+)?local[^.\r\n]*\.?[ \t]*/gi,
      ''
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const LEGACY_ADVANCE_TEMPLATE_BODY =
  'Adiantamento realizado com sucesso, {{nome_motorista}}! 💵✨\n\nO valor referente ao adiantamento do frete já foi creditado na sua conta. O comprovante de pagamento segue em anexo nesta mensagem.\n\nSeu embarque agora está atualizado e pronto para seguir viagem. Dirija com cuidado e mantenha a equipe informada sobre seu trajeto!';

function sanitizeTemplateLocalContact(tpl: WhatsAppTemplate): WhatsAppTemplate {
  if (!tpl?.body_text) return tpl;
  let body = tpl.body_text;
  // Atualiza automaticamente o texto legado padrão do Gatilho 4 (Ag. Adiantamento) para o novo padrão estruturado
  if (
    tpl.trigger_event === 'shipment.advance_paid' &&
    body.trim() === LEGACY_ADVANCE_TEMPLATE_BODY
  ) {
    const updatedDefault = DEFAULT_WHATSAPP_TEMPLATES.find(d => d.trigger_event === 'shipment.advance_paid');
    if (updatedDefault) {
      body = updatedDefault.body_text;
    }
  }
  const cleanedBody = sanitizeWhatsAppLocalContact(body);
  const cleanedTags = Array.isArray(tpl.available_tags)
    ? tpl.available_tags.filter(t => t.tag !== '{{contato_embarcador}}' && t.tag !== '{{contato_coleta}}')
    : tpl.available_tags;
  return { ...tpl, body_text: cleanedBody, available_tags: cleanedTags };
}

export async function getWhatsAppTemplates(): Promise<WhatsAppTemplate[]> {
  try {
    const { data, error } = await supabase
      .from('whatsapp_templates')
      .select('*')
      .order('created_at', { ascending: true });

    if (!error && data && data.length > 0) {
      return (data as WhatsAppTemplate[]).map(sanitizeTemplateLocalContact);
    }
  } catch (err) {
    console.warn('Usando templates locais:', err);
  }

  const local = localStorage.getItem(STORAGE_TEMPLATES_KEY);
  if (local) {
    try {
      return (JSON.parse(local) as WhatsAppTemplate[]).map(sanitizeTemplateLocalContact);
    } catch { /* ignore */ }
  }

  localStorage.setItem(STORAGE_TEMPLATES_KEY, JSON.stringify(DEFAULT_WHATSAPP_TEMPLATES));
  return DEFAULT_WHATSAPP_TEMPLATES;
}

export async function saveWhatsAppTemplate(template: WhatsAppTemplate): Promise<WhatsAppTemplate> {
  try {
    const { data, error } = await supabase
      .from('whatsapp_templates')
      .upsert(template)
      .select()
      .maybeSingle();

    if (!error && data) {
      const templates = await getWhatsAppTemplates();
      const updated = templates.map(t => t.id === data.id ? (data as WhatsAppTemplate) : t);
      if (!templates.some(t => t.id === data.id)) updated.push(data as WhatsAppTemplate);
      localStorage.setItem(STORAGE_TEMPLATES_KEY, JSON.stringify(updated));
      return data as WhatsAppTemplate;
    }
  } catch (err) {
    console.warn('Erro ao salvar template no Supabase, salvando localmente:', err);
  }

  const current = await getWhatsAppTemplates();
  const idx = current.findIndex(t => t.id === template.id);
  let updatedList: WhatsAppTemplate[];
  if (idx >= 0) {
    updatedList = [...current];
    updatedList[idx] = { ...template, updated_at: new Date().toISOString() };
  } else {
    updatedList = [...current, { ...template, id: template.id || `tpl_${Date.now()}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }];
  }

  localStorage.setItem(STORAGE_TEMPLATES_KEY, JSON.stringify(updatedList));
  return template;
}

export async function deleteWhatsAppTemplate(templateId: string): Promise<void> {
  try {
    await supabase.from('whatsapp_templates').delete().eq('id', templateId);
  } catch (err) {
    console.warn('Erro ao deletar no Supabase:', err);
  }

  const current = await getWhatsAppTemplates();
  const updated = current.filter(t => t.id !== templateId);
  localStorage.setItem(STORAGE_TEMPLATES_KEY, JSON.stringify(updated));
}

// =========================================================================
// MÉTODOS DE REGRAS E LOCAIS DE DISPARO AUTOMÁTICO
// =========================================================================

function normalizeRule(raw: any): WhatsAppAutomationRule {
  return {
    id: String(raw.id || `rule_${Date.now()}`),
    name: String(raw.name || 'Regra de Disparo'),
    description: raw.description || '',
    is_active: raw.is_active !== false,
    module: raw.module || 'shipments',
    trigger_event: raw.trigger_event || 'shipment.risk_pending',
    instance_key: raw.instance_key || undefined,
    template_id: raw.template_id || undefined,
    recipient_mode: raw.recipient_mode || 'driver',
    scope_branch_ids: Array.isArray(raw.scope_branch_ids) ? raw.scope_branch_ids : [],
    scope_client_ids: Array.isArray(raw.scope_client_ids) ? raw.scope_client_ids : [],
    scope_origins: Array.isArray(raw.scope_origins) ? raw.scope_origins : [],
    scope_destinations: Array.isArray(raw.scope_destinations) ? raw.scope_destinations : [],
    send_attachments: raw.send_attachments !== false,
    delay_seconds: typeof raw.delay_seconds === 'number' ? raw.delay_seconds : 2,
    created_at: raw.created_at || new Date().toISOString(),
    updated_at: raw.updated_at || new Date().toISOString()
  };
}

async function saveRulesToSharedSettings(rules: WhatsAppAutomationRule[]): Promise<void> {
  try {
    const { data: existingRow } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', 1)
      .maybeSingle();

    const currentPermissions = (existingRow?.permissions && typeof existingRow.permissions === 'object')
      ? { ...(existingRow.permissions as Record<string, any>) }
      : {};

    currentPermissions.whatsapp_automation_rules = rules;
    await supabase.from('profile_permissions').upsert({ id: 1, permissions: currentPermissions });
  } catch (err) {
    console.warn('[WhatsApp Rules] Falha ao sincronizar regras em profile_permissions:', err);
  }
}

export async function getWhatsAppAutomationRules(): Promise<WhatsAppAutomationRule[]> {
  try {
    const { data, error } = await supabase
      .from('whatsapp_automation_rules')
      .select('*')
      .order('created_at', { ascending: true });

    if (!error && data && data.length > 0) {
      const normalized = data.map(normalizeRule);
      try {
        localStorage.setItem(STORAGE_RULES_KEY, JSON.stringify(normalized));
      } catch { /* ignore */ }
      return normalized;
    }
  } catch (err) {
    console.warn('Tabela whatsapp_automation_rules indisponível, checando config compartilhada:', err);
  }

  // Fallback nuvem compartilhado em profile_permissions (funciona em todos os dispositivos mesmo antes da migration v2)
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', 1)
      .maybeSingle();
    const sharedRules = (data?.permissions as any)?.whatsapp_automation_rules;
    if (!error && Array.isArray(sharedRules) && sharedRules.length > 0) {
      const normalized = sharedRules.map(normalizeRule);
      try {
        localStorage.setItem(STORAGE_RULES_KEY, JSON.stringify(normalized));
      } catch { /* ignore */ }
      return normalized;
    }
  } catch { /* ignore */ }

  if (typeof window !== 'undefined') {
    const local = localStorage.getItem(STORAGE_RULES_KEY);
    if (local) {
      try {
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map(normalizeRule);
        }
      } catch { /* ignore */ }
    }
    try {
      localStorage.setItem(STORAGE_RULES_KEY, JSON.stringify(DEFAULT_WHATSAPP_AUTOMATION_RULES));
    } catch { /* ignore */ }
  }

  return DEFAULT_WHATSAPP_AUTOMATION_RULES;
}

export async function saveWhatsAppAutomationRule(rule: WhatsAppAutomationRule): Promise<WhatsAppAutomationRule> {
  const payload = normalizeRule({
    ...rule,
    id: rule.id || `rule_${Date.now()}`,
    updated_at: new Date().toISOString()
  });

  const current = await getWhatsAppAutomationRules();
  const updated = current.some(r => r.id === payload.id)
    ? current.map(r => (r.id === payload.id ? payload : r))
    : [...current, payload];

  try {
    await supabase
      .from('whatsapp_automation_rules')
      .upsert(payload, { onConflict: 'id' });
  } catch (err) {
    console.warn('Tabela whatsapp_automation_rules ainda não criada, salvando em config compartilhada:', err);
  }

  await saveRulesToSharedSettings(updated);
  localStorage.setItem(STORAGE_RULES_KEY, JSON.stringify(updated));
  broadcastWhatsAppEvent('rules_updated', { rules: updated });
  return payload;
}

export async function toggleWhatsAppAutomationRule(ruleId: string, isActive: boolean): Promise<WhatsAppAutomationRule | null> {
  const current = await getWhatsAppAutomationRules();
  const target = current.find(r => r.id === ruleId);
  if (!target) return null;
  return saveWhatsAppAutomationRule({ ...target, is_active: isActive });
}

export async function deleteWhatsAppAutomationRule(ruleId: string): Promise<void> {
  try {
    await supabase.from('whatsapp_automation_rules').delete().eq('id', ruleId);
  } catch (err) {
    console.warn('Erro ao excluir regra no Supabase:', err);
  }

  const current = await getWhatsAppAutomationRules();
  const updated = current.filter(r => r.id !== ruleId);
  await saveRulesToSharedSettings(updated);
  localStorage.setItem(STORAGE_RULES_KEY, JSON.stringify(updated));
  broadcastWhatsAppEvent('rules_updated', { rules: updated });
}

// =========================================================================
// MÉTODOS DE FILA, DISPAROS REAIS & LOGS
// =========================================================================

function buildSupabaseQueuePayload(item: WhatsAppQueueItem): Record<string, any> {
  return {
    id: isValidUuid(item.id) ? item.id : generateUuid(),
    instance_id: isValidUuid(item.instance_id) ? item.instance_id : null,
    template_id: isValidUuid(item.template_id) ? item.template_id : null,
    shipment_id: isValidUuid(item.shipment_id) ? item.shipment_id : null,
    shipment_ref: item.shipment_ref || item.shipment_id || null,
    template_ref: item.template_ref || item.template_id || null,
    instance_key: item.instance_key || null,
    rule_id: item.rule_id || null,
    recipient_phone: item.recipient_phone,
    recipient_name: item.recipient_name || null,
    message_type: item.message_type || 'text',
    rendered_body: item.rendered_body,
    media_url: item.media_url && item.media_url.length < 2000 ? item.media_url : null,
    media_filename: item.media_filename || null,
    media_caption: item.media_caption || null,
    status: item.status,
    attempts: item.attempts ?? 1,
    max_attempts: item.max_attempts ?? 3,
    scheduled_for: item.scheduled_for || new Date().toISOString(),
    sent_at: item.sent_at || null,
    error_message: item.error_message || null,
    external_message_id: item.external_message_id || null,
    idempotency_key: item.idempotency_key || null,
    metadata: item.metadata || {},
    created_at: item.created_at || new Date().toISOString(),
    updated_at: item.updated_at || new Date().toISOString()
  };
}

async function persistQueueItem(item: WhatsAppQueueItem): Promise<WhatsAppQueueItem> {
  try {
    const dbRow = buildSupabaseQueuePayload(item);
    let { data, error } = await supabase
      .from('whatsapp_messages_queue')
      .upsert(dbRow, { onConflict: 'id' })
      .select()
      .maybeSingle();

    if (error && (error.code === 'PGRST204' || String(error.message || '').includes('schema cache'))) {
      const baseV1QueueRow = {
        id: dbRow.id,
        instance_id: dbRow.instance_id,
        template_id: dbRow.template_id,
        shipment_id: dbRow.shipment_id,
        recipient_phone: dbRow.recipient_phone,
        recipient_name: dbRow.recipient_name,
        message_type: dbRow.message_type === 'sticker' ? 'image' : dbRow.message_type,
        rendered_body: dbRow.rendered_body,
        media_url: dbRow.media_url,
        media_filename: dbRow.media_filename,
        media_caption: dbRow.media_caption,
        status: dbRow.status,
        attempts: dbRow.attempts,
        max_attempts: dbRow.max_attempts,
        scheduled_for: dbRow.scheduled_for,
        sent_at: dbRow.sent_at,
        error_message: dbRow.error_message,
        external_message_id: dbRow.external_message_id,
        idempotency_key: dbRow.idempotency_key,
        created_at: dbRow.created_at,
        updated_at: dbRow.updated_at
      };
      const retry = await supabase
        .from('whatsapp_messages_queue')
        .upsert(baseV1QueueRow, { onConflict: 'id' })
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (!error && data) {
      const saved = { ...item, ...data } as WhatsAppQueueItem;
      const localRaw = localStorage.getItem(STORAGE_QUEUE_KEY);
      const localList: WhatsAppQueueItem[] = localRaw ? JSON.parse(localRaw) : [];
      const updated = [saved, ...localList.filter(q => q.id !== saved.id)].slice(0, 200);
      localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(updated));
      broadcastWhatsAppEvent(saved.status === 'sent' ? 'message_sent' : 'message_queued', { item: saved });
      return saved;
    }
  } catch (err) {
    console.warn('Erro ao salvar na fila do Supabase, usando local:', err);
  }

  const localRaw = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_QUEUE_KEY) : null;
  const localList: WhatsAppQueueItem[] = localRaw ? (() => { try { return JSON.parse(localRaw); } catch { return []; } })() : [];
  const updated = [item, ...localList.filter(q => q.id !== item.id)].slice(0, 200);
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(updated));
  }
  broadcastWhatsAppEvent(item.status === 'sent' ? 'message_sent' : 'message_queued', { item });
  return item;
}

async function sendToEvolutionGateway(params: {
  instanceName: string;
  cleanPhone: string;
  renderedBody: string;
  messageType?: WhatsAppMessageType;
  mediaUrl?: string;
  mediaFilename?: string;
  mediaCaption?: string;
}): Promise<{ externalId: string }> {
  let endpoint = `/message/sendText/${params.instanceName}`;
  let bodyPayload: any = {
    number: params.cleanPhone,
    text: params.renderedBody
  };

  let fallbackUrlPayload: any = null;

  if (params.messageType === 'audio' || (params.mediaUrl && params.mediaUrl.startsWith('data:audio'))) {
    const prepared = params.mediaUrl ? await prepareMediaForEvolution(params.mediaUrl, params.mediaFilename) : null;
    endpoint = `/message/sendWhatsAppAudio/${params.instanceName}`;
    bodyPayload = {
      number: params.cleanPhone,
      audio: prepared?.media || params.mediaUrl
    };
  } else if (params.mediaUrl) {
    const prepared = await prepareMediaForEvolution(params.mediaUrl, params.mediaFilename);
    endpoint = `/message/sendMedia/${params.instanceName}`;
    bodyPayload = {
      number: params.cleanPhone,
      mediatype: prepared.mediatype,
      mimetype: prepared.mimetype,
      media: prepared.media,
      caption: params.mediaCaption || params.renderedBody,
      fileName: prepared.fileName || params.mediaFilename || 'comprovante.pdf'
    };
    if (prepared.fallbackUrl && prepared.media !== prepared.fallbackUrl) {
      fallbackUrlPayload = {
        ...bodyPayload,
        media: prepared.fallbackUrl
      };
    }
  }

  let gatewayRes = await fetchEvolution(endpoint, {
    method: 'POST',
    body: JSON.stringify(bodyPayload)
  });

  // Se o envio em Base64 falhar (ex: limite de payload no gateway), tenta automaticamente via URL pública
  if (!gatewayRes.ok && fallbackUrlPayload) {
    console.warn(`[Evolution API] Falha ao enviar mídia em Base64 (HTTP ${gatewayRes.status}), tentando fallback via URL pública...`);
    gatewayRes = await fetchEvolution(endpoint, {
      method: 'POST',
      body: JSON.stringify(fallbackUrlPayload)
    });
  }

  if (!gatewayRes.ok) {
    const errData = await gatewayRes.json().catch(() => ({}));
    const rawMsg = errData?.response?.message || errData?.message || errData?.error;
    const errMsg = Array.isArray(rawMsg)
      ? rawMsg.join(', ')
      : (typeof rawMsg === 'string' ? rawMsg : `Erro HTTP ${gatewayRes.status} ao enviar pelo WhatsApp`);
    throw new Error(errMsg);
  }

  const resData = await gatewayRes.json().catch(() => ({}));
  return {
    externalId: resData?.key?.id || resData?.messageId || `wamid.${Date.now()}`
  };
}

export async function getWhatsAppQueue(): Promise<WhatsAppQueueItem[]> {
  try {
    const { data, error } = await supabase
      .from('whatsapp_messages_queue')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);

    if (!error && data) {
      return data as WhatsAppQueueItem[];
    }
  } catch (err) {
    console.warn('Usando fila local de WhatsApp:', err);
  }

  const local = localStorage.getItem(STORAGE_QUEUE_KEY);
  if (local) {
    try {
      return JSON.parse(local);
    } catch { /* ignore */ }
  }

  const sampleQueue: WhatsAppQueueItem[] = [];
  localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(sampleQueue));
  return sampleQueue;
}

export async function enqueueWhatsAppMessage(params: {
  recipientPhone: string;
  recipientName?: string;
  templateId?: string;
  shipmentId?: string;
  ruleId?: string;
  instanceKey?: string;
  idempotencyKey?: string;
  messageType?: WhatsAppMessageType;
  renderedBody: string;
  mediaUrl?: string;
  mediaFilename?: string;
  mediaCaption?: string;
  metadata?: Record<string, any>;
}): Promise<WhatsAppQueueItem> {
  const cleanPhone = sanitizePhoneNumber(params.recipientPhone);
  const cfg = await ensureGatewayConfig();
  const targetInstanceKey = params.instanceKey || cfg.instanceName;
  const inst = await getWhatsAppInstance();
  const resolvedMessageType: WhatsAppMessageType = params.messageType || (params.mediaUrl ? 'document' : 'text');
  const sanitizedInput = sanitizeWhatsAppLocalContact(params.renderedBody);
  const finalBody = resolvedMessageType === 'text'
    ? appendTranscunhaAppFooter(sanitizedInput)
    : sanitizedInput;

  const newItem: WhatsAppQueueItem = {
    id: generateUuid(),
    instance_id: isValidUuid(inst.id) ? inst.id : undefined,
    instance_key: targetInstanceKey,
    rule_id: params.ruleId,
    recipient_phone: cleanPhone,
    recipient_name: params.recipientName,
    template_id: params.templateId,
    template_ref: params.templateId,
    shipment_id: params.shipmentId,
    shipment_ref: params.shipmentId,
    message_type: resolvedMessageType,
    rendered_body: finalBody,
    media_url: params.mediaUrl,
    media_filename: params.mediaFilename,
    media_caption: params.mediaCaption,
    status: 'pending',
    attempts: 1,
    max_attempts: 3,
    metadata: params.metadata || {},
    idempotency_key: params.idempotencyKey,
    scheduled_for: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  try {
    const { externalId } = await sendToEvolutionGateway({
      instanceName: targetInstanceKey,
      cleanPhone,
      renderedBody: finalBody,
      messageType: newItem.message_type,
      mediaUrl: params.mediaUrl,
      mediaFilename: params.mediaFilename,
      mediaCaption: params.mediaCaption
    });
    newItem.status = 'sent';
    newItem.sent_at = new Date().toISOString();
    newItem.external_message_id = externalId;
    return await persistQueueItem(newItem);
  } catch (err: any) {
    const errMsg = err?.message || 'Servidor Evolution API indisponível ou WhatsApp desconectado';
    newItem.status = 'failed';
    newItem.error_message = errMsg;
    await persistQueueItem(newItem);
    throw new Error(`Falha no envio do WhatsApp: ${errMsg}`);
  }
}

/**
 * @deprecated Mantido apenas para compatibilidade. Use conexão real via QR Code / Pairing Code.
 */
export async function activateAlwaysOnlineMode(_phoneNumber?: string, _companyName?: string): Promise<WhatsAppInstance> {
  return syncWhatsAppInstanceFromGateway();
}

/**
 * Enfileira e despacha uma mensagem real pelo WhatsApp conectado (sem simulação de envio)
 */
export async function enqueueAndDispatchMessage(params: {
  phone: string;
  recipientName?: string;
  renderedBody: string;
  templateId?: string;
  driverId?: string;
  shipmentId?: string;
  ruleId?: string;
  instanceKey?: string;
  idempotencyKey?: string;
  mediaType?: WhatsAppMessageType;
  mediaUrl?: string;
  mediaFilename?: string;
  metadata?: Record<string, any>;
}): Promise<WhatsAppQueueItem> {
  const cfg = await ensureGatewayConfig();
  const cleanPhone = sanitizePhoneNumber(params.phone);
  const targetInstanceKey = params.instanceKey || cfg.instanceName;
  const inst = await getWhatsAppInstance();
  const resolvedMessageType: WhatsAppMessageType = params.mediaType || (params.mediaUrl ? 'document' : 'text');
  const sanitizedInput = sanitizeWhatsAppLocalContact(params.renderedBody);
  const finalBody = resolvedMessageType === 'text'
    ? appendTranscunhaAppFooter(sanitizedInput)
    : sanitizedInput;

  // Verifica idempotência local rápida para evitar duplicidade por clique duplo
  if (params.idempotencyKey) {
    const existingQueue = await getWhatsAppQueue();
    const alreadySent = existingQueue.find(
      q => q.idempotency_key === params.idempotencyKey && (q.status === 'sent' || q.status === 'delivered' || q.status === 'read')
    );
    if (alreadySent) {
      return alreadySent;
    }
  }

  const newItem: WhatsAppQueueItem = {
    id: generateUuid(),
    instance_id: isValidUuid(inst.id) ? inst.id : undefined,
    instance_key: targetInstanceKey,
    rule_id: params.ruleId,
    driver_id: params.driverId,
    shipment_id: params.shipmentId,
    shipment_ref: params.shipmentId,
    recipient_phone: cleanPhone,
    recipient_name: params.recipientName || params.metadata?.driverName,
    phone_number: cleanPhone,
    template_id: params.templateId,
    template_ref: params.templateId,
    message_type: resolvedMessageType,
    rendered_body: finalBody,
    message_body: finalBody,
    media_url: params.mediaUrl,
    media_filename: params.mediaFilename,
    status: 'pending',
    attempts: 1,
    max_attempts: 3,
    retry_count: 0,
    metadata: params.metadata || {},
    idempotency_key: params.idempotencyKey,
    scheduled_for: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  try {
    const { externalId } = await sendToEvolutionGateway({
      instanceName: targetInstanceKey,
      cleanPhone,
      renderedBody: finalBody,
      messageType: newItem.message_type,
      mediaUrl: params.mediaUrl,
      mediaFilename: params.mediaFilename
    });
    newItem.status = 'sent';
    newItem.sent_at = new Date().toISOString();
    newItem.external_message_id = externalId;
    return await persistQueueItem(newItem);
  } catch (err: any) {
    const errMsg = err?.message || 'WhatsApp desconectado ou servidor Evolution API inacessível';
    newItem.status = 'failed';
    newItem.error_message = errMsg;
    const savedFailed = await persistQueueItem(newItem);
    console.warn('[Evolution API] Envio registrado como FALHA (sem simulação):', errMsg);
    return savedFailed;
  }
}

export async function processQueueItemImmediately(queueId: string): Promise<WhatsAppQueueItem> {
  const queue = await getWhatsAppQueue();
  const item = queue.find(q => q.id === queueId);
  if (!item) throw new Error('Mensagem não localizada na fila');

  const cfg = getGatewayConfig();
  const targetInstanceKey = item.instance_key || cfg.instanceName;

  try {
    const { externalId } = await sendToEvolutionGateway({
      instanceName: targetInstanceKey,
      cleanPhone: sanitizePhoneNumber(item.recipient_phone),
      renderedBody: item.rendered_body,
      messageType: item.message_type,
      mediaUrl: item.media_url,
      mediaFilename: item.media_filename,
      mediaCaption: item.media_caption
    });

    const updatedItem: WhatsAppQueueItem = {
      ...item,
      status: 'sent',
      sent_at: new Date().toISOString(),
      attempts: (item.attempts || 0) + 1,
      external_message_id: externalId,
      error_message: undefined,
      updated_at: new Date().toISOString()
    };
    return await persistQueueItem(updatedItem);
  } catch (err: any) {
    const failedItem: WhatsAppQueueItem = {
      ...item,
      status: 'failed',
      attempts: (item.attempts || 0) + 1,
      error_message: err?.message || 'Falha ao reenviar pelo WhatsApp',
      updated_at: new Date().toISOString()
    };
    await persistQueueItem(failedItem);
    throw err;
  }
}

export async function retryFailedQueueItem(queueId: string): Promise<WhatsAppQueueItem> {
  const queue = await getWhatsAppQueue();
  const item = queue.find(q => q.id === queueId);
  if (!item) throw new Error('Mensagem não localizada');

  const updatedItem: WhatsAppQueueItem = {
    ...item,
    status: 'pending',
    scheduled_for: new Date().toISOString(),
    error_message: undefined,
    updated_at: new Date().toISOString()
  };

  try {
    await supabase.from('whatsapp_messages_queue').upsert(updatedItem);
  } catch { /* ignore */ }

  const updatedQueue = queue.map(q => q.id === queueId ? updatedItem : q);
  localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(updatedQueue));
  return updatedItem;
}

/**
 * Exclui um item específico da fila / log de mensagens
 */
export async function deleteQueueItem(queueId: string): Promise<void> {
  try {
    await supabase.from('whatsapp_messages_queue').delete().eq('id', queueId);
  } catch (err) {
    console.warn('Erro ao excluir mensagem no Supabase:', err);
  }

  const queue = await getWhatsAppQueue();
  const updated = queue.filter(q => q.id !== queueId);
  localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(updated));
}

/**
 * Limpa todos os registros da fila / histórico de envios
 */
export async function clearWhatsAppQueue(): Promise<void> {
  try {
    await supabase.from('whatsapp_messages_queue').delete().neq('id', '_none_');
  } catch (err) {
    console.warn('Erro ao limpar fila no Supabase:', err);
  }

  localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify([]));
}

// =========================================================================
// MÉTODOS DE CONVERSAS & CHAT AO VIVO (WHATSAPP WEB INTEGRADO)
// =========================================================================

/**
 * Retorna as conversas ativas no WhatsApp, mesclando dados da Evolution API,
 * mensagens enviadas na fila e dados locais de cache.
 */
/**
 * Auxiliar para extrair o texto, áudio, imagem, figurinha e documentos de uma mensagem da Evolution API
 */
export function extractMessageContent(r: any): { 
  text: string; 
  mediaUrl?: string; 
  mediaType?: WhatsAppMessageType; 
  mediaFilename?: string;
  mediaDuration?: number;
  mediaSize?: string;
} {
  if (!r) return { text: 'Mensagem' };
  
  let m = r.message || {};
  // Desembrulha contêineres aninhados (ephemeral, viewOnce, etc.)
  let depth = 0;
  while (
    depth < 5 &&
    (m.ephemeralMessage?.message ||
      m.viewOnceMessage?.message ||
      m.viewOnceMessageV2?.message ||
      m.viewOnceMessageV2Extension?.message ||
      m.documentWithCaptionMessage?.message)
  ) {
    m =
      m.ephemeralMessage?.message ||
      m.viewOnceMessage?.message ||
      m.viewOnceMessageV2?.message ||
      m.viewOnceMessageV2Extension?.message ||
      m.documentWithCaptionMessage?.message;
    depth++;
  }
  
  // 1. Imagem
  if (m.imageMessage) {
    const rawUrl = m.imageMessage.url || r.mediaUrl || '';
    const rawB64 = m.imageMessage.base64 || r.base64 || m.imageMessage.jpegThumbnail;
    let finalUrl = rawUrl;
    if (rawB64) {
      finalUrl = rawB64.startsWith('data:') ? rawB64 : `data:${m.imageMessage.mimetype || 'image/jpeg'};base64,${rawB64}`;
    }
    const caption = m.imageMessage.caption ? m.imageMessage.caption : '';
    return { 
      text: caption || 'Foto', 
      mediaUrl: finalUrl || rawUrl, 
      mediaType: 'image' 
    };
  }

  // 2. Áudio / Mensagem de Voz
  if (m.audioMessage) {
    const secs = m.audioMessage.seconds || Math.round(Number(m.audioMessage.fileLength || 0) / 16000) || 0;
    const rawUrl = m.audioMessage.url || r.mediaUrl || '';
    const rawB64 = m.audioMessage.base64 || r.base64;
    let finalUrl = rawUrl;
    if (rawB64) {
      finalUrl = rawB64.startsWith('data:') ? rawB64 : `data:${m.audioMessage.mimetype || 'audio/ogg; codecs=opus'};base64,${rawB64}`;
    }
    return { 
      text: m.audioMessage.ptt ? 'Mensagem de voz' : 'Áudio', 
      mediaUrl: finalUrl || rawUrl, 
      mediaType: 'audio',
      mediaDuration: secs
    };
  }

  // 3. Figurinha (Sticker)
  if (m.stickerMessage) {
    const rawUrl = m.stickerMessage.url || r.mediaUrl || '';
    const rawB64 = m.stickerMessage.base64 || r.base64;
    let finalUrl = rawUrl;
    if (rawB64) {
      finalUrl = rawB64.startsWith('data:') ? rawB64 : `data:image/webp;base64,${rawB64}`;
    }
    return { 
      text: 'Figurinha', 
      mediaUrl: finalUrl || rawUrl, 
      mediaType: 'sticker' 
    };
  }

  // 4. Documento (PDF, DOCX, XLSX, etc.)
  if (m.documentMessage) {
    const fileName = m.documentMessage.fileName || m.documentMessage.title || 'Documento.pdf';
    const rawUrl = m.documentMessage.url || r.mediaUrl || '';
    const rawB64 = m.documentMessage.base64 || r.base64;
    let finalUrl = rawUrl;
    if (rawB64) {
      finalUrl = rawB64.startsWith('data:') ? rawB64 : `data:${m.documentMessage.mimetype || 'application/pdf'};base64,${rawB64}`;
    }
    const bytes = m.documentMessage.fileLength;
    const sizeStr = bytes ? (bytes > 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`) : undefined;
    return { 
      text: m.documentMessage.caption || fileName, 
      mediaUrl: finalUrl || rawUrl, 
      mediaFilename: fileName, 
      mediaType: 'document',
      mediaSize: sizeStr
    };
  }

  // 5. Vídeo
  if (m.videoMessage) {
    const caption = m.videoMessage.caption ? m.videoMessage.caption : 'Vídeo';
    const rawUrl = m.videoMessage.url || r.mediaUrl || '';
    const rawB64 = m.videoMessage.base64 || r.base64;
    let finalUrl = rawUrl;
    if (rawB64) {
      finalUrl = rawB64.startsWith('data:') ? rawB64 : `data:${m.videoMessage.mimetype || 'video/mp4'};base64,${rawB64}`;
    }
    return { 
      text: caption, 
      mediaUrl: finalUrl || rawUrl, 
      mediaType: 'video' 
    };
  }

  // 6. Reação com Emojis
  if (m.reactionMessage) {
    return {
      text: m.reactionMessage.text ? `Reação: ${m.reactionMessage.text}` : 'Reação',
      mediaType: 'text'
    };
  }

  // 7. Texto Padrão e Variações
  if (m.conversation) {
    return { text: m.conversation, mediaType: 'text' };
  }
  if (m.extendedTextMessage?.text) {
    return { text: m.extendedTextMessage.text, mediaType: 'text' };
  }
  if (r.body && typeof r.body === 'string') {
    return { text: r.body, mediaType: 'text' };
  }
  if (r.text && typeof r.text === 'string') {
    return { text: r.text, mediaType: 'text' };
  }
  if (typeof r.content === 'string' && r.content.trim()) {
    return { text: r.content, mediaType: 'text' };
  }
  if (m.contactMessage) {
    return { text: `👤 Contato: ${m.contactMessage.displayName || ''}`, mediaType: 'text' };
  }
  if (m.locationMessage) {
    return { text: '📍 Localização compartilhada', mediaType: 'text' };
  }

  return { text: r.pushName ? `Mensagem de ${r.pushName}` : 'Mensagem', mediaType: 'text' };
}

/**
 * Sincroniza todo o histórico de conversas, contatos e mensagens reais com a Evolution API
 */
export async function syncAllWhatsAppConversationsAndHistory(options: { limit?: number } = {}): Promise<{
  success: boolean;
  chatsCount: number;
  messagesCount: number;
  chats: WhatsAppChat[];
}> {
  const currentInstance = await getWhatsAppInstance();
  // Se a instância NÃO estiver explicitamente conectada, não busca nem restaura nenhum histórico
  if (currentInstance.status !== 'connected' || !currentInstance.phone_number) {
    return {
      success: false,
      chatsCount: 0,
      messagesCount: 0,
      chats: []
    };
  }

  const cfg = getGatewayConfig();
  const limit = options.limit || 150;
  const chatMap = new Map<string, WhatsAppChat>();
  const messagesByChat = new Map<string, WhatsAppChatMessage[]>();

  try {
    // 1. Busca contatos reais da instância no Evolution API
    const contactMap = new Map<string, any>();
    try {
      const contactsRes = await fetchEvolution(`/chat/findContacts/${cfg.instanceName}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ where: {}, limit: 500 })
      });
      if (contactsRes.ok) {
        const contactsData = await contactsRes.json();
        const contactsList = Array.isArray(contactsData) ? contactsData : [];
        contactsList.forEach((c: any) => {
          if (c.remoteJid) {
            contactMap.set(c.remoteJid, c);
            const cleanPhone = sanitizePhoneNumber(c.remoteJid.replace(/@.+$/, ''));
            if (cleanPhone) contactMap.set(cleanPhone, c);
          }
        });
      }
    } catch (err) {
      console.warn('Erro ao buscar contatos na Evolution API:', err);
    }

    // 2. Busca lote recente de mensagens reais
    let totalMessagesImported = 0;
    try {
      const msgsRes = await fetchEvolution(`/chat/findMessages/${cfg.instanceName}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ where: {}, limit })
      });

      if (msgsRes.ok) {
        const evoData = await msgsRes.json();
        const records = Array.isArray(evoData) ? evoData : (evoData?.messages?.records || evoData?.messages || []);

        records.forEach((r: any) => {
          const rawJid = r.key?.remoteJidAlt || r.key?.remoteJid || '';
          if (!rawJid || rawJid.includes('status@broadcast')) return;

          const isGroup = rawJid.includes('@g.us');
          const cleanPhone = sanitizePhoneNumber(rawJid.replace(/@.+$/, ''));
          const contactInfo = contactMap.get(rawJid) || (cleanPhone ? contactMap.get(cleanPhone) : null);

          let displayName = contactInfo?.pushName || r.pushName;
          if (!displayName || displayName === '😄' || displayName.startsWith('55')) {
            if (isGroup) {
              displayName = contactInfo?.pushName || `Grupo ${cleanPhone.slice(-4)}`;
            } else {
              displayName = contactInfo?.pushName || r.pushName || (cleanPhone ? formatDisplayPhone(cleanPhone) : 'Contato');
            }
          }

          const parsedContent = extractMessageContent(r);
          const ts = r.messageTimestamp ? new Date(Number(r.messageTimestamp) * 1000).toISOString() : new Date().toISOString();
          const isFromMe = !!r.key?.fromMe;
          const msgId = r.id || r.key?.id || `evo_${Date.now()}_${Math.random()}`;

          const chatMsg: WhatsAppChatMessage = {
            id: msgId,
            remote_jid: rawJid,
            from_me: isFromMe,
            text: parsedContent.text,
            media_url: parsedContent.mediaUrl,
            media_type: parsedContent.mediaType,
            media_filename: parsedContent.mediaFilename,
            timestamp: ts,
            status: isFromMe ? 'read' : 'delivered',
            sender_name: isFromMe ? 'Transcunha Logística' : (r.pushName || displayName)
          };

          // Agrupa mensagens pelo telefone/JID
          const chatKey = cleanPhone || rawJid;
          if (!messagesByChat.has(chatKey)) {
            messagesByChat.set(chatKey, []);
          }
          messagesByChat.get(chatKey)!.push(chatMsg);
          totalMessagesImported++;

          // Atualiza lista de conversas
          const existingChat = chatMap.get(chatKey);
          if (!existingChat || new Date(ts).getTime() > new Date(existingChat.updated_at || 0).getTime()) {
            chatMap.set(chatKey, {
              id: `chat_${chatKey}`,
              remote_jid: rawJid,
              phone_number: cleanPhone || rawJid,
              name: displayName,
              push_name: r.pushName || contactInfo?.pushName,
              profile_pic_url: contactInfo?.profilePicUrl,
              unread_count: 0,
              is_group: isGroup,
              last_message: {
                id: msgId,
                text: parsedContent.text,
                timestamp: ts,
                from_me: isFromMe,
                status: isFromMe ? 'read' : 'delivered'
              },
              updated_at: ts
            });
          }
        });
      }
    } catch (err) {
      console.warn('Erro ao buscar mensagens na Evolution API:', err);
    }

    // 3. Salva mensagens de cada chat no localStorage
    messagesByChat.forEach((msgs, chatKey) => {
      try {
        const sorted = msgs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        localStorage.setItem(`${STORAGE_CHAT_MSGS_KEY}_${chatKey}`, JSON.stringify(sorted));
      } catch { /* ignore */ }
    });

    // 4. Converte e persiste lista ordenada de chats
    const sortedChats = Array.from(chatMap.values()).sort((a, b) => {
      return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
    });

    if (sortedChats.length > 0) {
      try {
        localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(sortedChats));
      } catch { /* ignore */ }
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('transcunha:whatsapp_history_synced', {
        detail: { chatsCount: sortedChats.length, messagesCount: totalMessagesImported }
      }));
    }

    // Transmite sincronização em tempo real para todos os outros usuários
    broadcastWhatsAppEvent('chat_history_synced', {
      chatsCount: sortedChats.length,
      messagesCount: totalMessagesImported,
      chats: sortedChats
    });

    return {
      success: true,
      chatsCount: sortedChats.length,
      messagesCount: totalMessagesImported,
      chats: sortedChats
    };
  } catch (err) {
    console.error('Falha geral na sincronização de histórico:', err);
    return {
      success: false,
      chatsCount: 0,
      messagesCount: 0,
      chats: []
    };
  }
}

/**
 * Retorna as conversas ativas no WhatsApp, mesclando dados da Evolution API,
 * mensagens enviadas na fila e dados locais de cache.
 */
export async function getWhatsAppChats(): Promise<WhatsAppChat[]> {
  const cfg = getGatewayConfig();
  const currentInstance = await getWhatsAppInstance();

  // Se o WhatsApp estiver explicitamente desconectado, não carrega conversas
  if (currentInstance.status === 'disconnected') {
    return [];
  }

  const chatMap = new Map<string, WhatsAppChat>();

  // 1. Carrega dados de conversas do localStorage primeiro
  try {
    const localChats = localStorage.getItem(STORAGE_CHATS_KEY);
    if (localChats) {
      const parsed: WhatsAppChat[] = JSON.parse(localChats);
      parsed.forEach(c => {
        if (c.phone_number) {
          const key = sanitizePhoneNumber(c.phone_number) || c.phone_number;
          chatMap.set(key, c);
        }
      });
    }
  } catch (err) {
    console.warn('Erro ao ler chats locais:', err);
  }

  // 2. Extrai conversas a partir dos itens já disparados na fila (queue)
  try {
    const queue = await getWhatsAppQueue();
    queue.forEach(item => {
      const phone = sanitizePhoneNumber(item.recipient_phone || (item as any).phone_number || '');
      if (!phone) return;

      const existing = chatMap.get(phone);
      const itemTimestamp = item.sent_at || item.created_at;

      if (!existing || new Date(itemTimestamp).getTime() > new Date(existing.updated_at || 0).getTime()) {
        chatMap.set(phone, {
          id: `chat_${phone}`,
          remote_jid: `${phone}@s.whatsapp.net`,
          phone_number: phone,
          name: item.recipient_name || existing?.name || `Motorista (${formatDisplayPhone(phone)})`,
          unread_count: 0,
          last_message: {
            id: item.id,
            text: item.rendered_body || item.message_body || (item.media_filename ? `[Documento: ${item.media_filename}]` : 'Mensagem enviada'),
            timestamp: itemTimestamp,
            from_me: true,
            status: item.status
          },
          updated_at: itemTimestamp
        });
      }
    });
  } catch (err) {
    console.warn('Erro ao mapear chats da fila:', err);
  }

  // 3. Se ainda não houver conversas ou tiver poucas e estiver conectado, tenta sincronizar direto da Evolution API
  if (chatMap.size === 0 && currentInstance.status === 'connected') {
    try {
      const syncRes = await syncAllWhatsAppConversationsAndHistory({ limit: 50 });
      if (syncRes.chats && syncRes.chats.length > 0) {
        return syncRes.chats;
      }
    } catch { /* ignore */ }
  }

  const result = Array.from(chatMap.values()).sort((a, b) => {
    return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
  });

  return result;
}

/**
 * Retorna as mensagens de um chat específico, mesclando mensagens da Evolution API,
 * mensagens enfileiradas e histórico local.
 */
export async function getWhatsAppChatMessages(remoteJidOrPhone: string): Promise<WhatsAppChatMessage[]> {
  const currentInstance = await getWhatsAppInstance();
  // Se o WhatsApp estiver desconectado, não retorna mensagens
  if (currentInstance.status !== 'connected') {
    return [];
  }

  const cleanPhone = sanitizePhoneNumber(remoteJidOrPhone.replace(/@.+$/, '')) || remoteJidOrPhone;
  const cfg = getGatewayConfig();
  const messagesMap = new Map<string, WhatsAppChatMessage>();

  // 1. Mensagens do cache local (localStorage) considerando variações de número
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_CHAT_MSGS_KEY)) {
        const keyPhone = key.replace(`${STORAGE_CHAT_MSGS_KEY}_`, '');
        if (arePhoneNumbersEqual(keyPhone, cleanPhone)) {
          const raw = localStorage.getItem(key);
          if (raw) {
            const parsed: WhatsAppChatMessage[] = JSON.parse(raw);
            parsed.forEach(m => messagesMap.set(m.id, m));
          }
        }
      }
    }
  } catch (err) {
    console.warn('Erro ao ler mensagens locais:', err);
  }

  // 2. Mensagens da fila de disparos (queue)
  try {
    const queue = await getWhatsAppQueue();
    const phoneMatches = queue.filter(q => {
      const qPhone = q.recipient_phone || (q as any).phone_number || '';
      return arePhoneNumbersEqual(qPhone, cleanPhone);
    });

    phoneMatches.forEach(item => {
      if (!messagesMap.has(item.id)) {
        messagesMap.set(item.id, {
          id: item.id,
          remote_jid: `${cleanPhone}@s.whatsapp.net`,
          from_me: true,
          text: item.rendered_body || item.message_body || '',
          media_url: item.media_url,
          media_type: item.message_type,
          media_filename: item.media_filename,
          timestamp: item.sent_at || item.created_at,
          status: item.status,
          sender_name: item.recipient_name || 'Transcunha Logística'
        });
      }
    });
  } catch (err) {
    console.warn('Erro ao sincronizar mensagens da fila:', err);
  }

  // 3. Estratégia A: Busca mensagens direcionadas por JID na Evolution API
  try {
    const jidPatterns = getPossibleJids(cleanPhone);

    for (const jid of jidPatterns) {
      try {
        // Tenta formato padrão Evolution v1 / v2
        const res = await fetchEvolution(`/chat/findMessages/${cfg.instanceName}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            where: {
              key: {
                remoteJid: jid
              }
            },
            limit: 100
          })
        });

        if (res.ok) {
          const evoData = await res.json();
          const records = Array.isArray(evoData) ? evoData : (evoData?.messages?.records || evoData?.messages || []);
          if (Array.isArray(records) && records.length > 0) {
            records.forEach((msg: any) => {
              const msgId = msg.key?.id || msg.id || `evo_${Date.now()}_${Math.random()}`;
              const isFromMe = !!msg.key?.fromMe;
              const parsed = extractMessageContent(msg);
              const ts = msg.messageTimestamp ? new Date(Number(msg.messageTimestamp) * 1000).toISOString() : (msg.createdAt || new Date().toISOString());

              messagesMap.set(msgId, {
                id: msgId,
                remote_jid: msg.key?.remoteJid || jid,
                from_me: isFromMe,
                text: parsed.text,
                media_url: parsed.mediaUrl,
                media_type: parsed.mediaType,
                media_filename: parsed.mediaFilename,
                media_duration: parsed.mediaDuration,
                media_size: parsed.mediaSize,
                timestamp: ts,
                status: isFromMe ? 'read' : 'delivered',
                sender_name: isFromMe ? 'Transcunha Logística' : (msg.pushName || 'Contato')
              });
            });
          }
        }
      } catch { /* ignore specific jid error */ }
    }
  } catch (err) {
    console.warn('Evolution API findMessages targeted error:', err);
  }

  // 4. Estratégia B (Global Recent Feed): Busca lote recente geral de mensagens para capturar respostas em tempo real
  try {
    const globalRes = await fetchEvolution(`/chat/findMessages/${cfg.instanceName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        where: {},
        limit: 150
      })
    });

    if (globalRes.ok) {
      const evoGlobal = await globalRes.json();
      const globalRecords = Array.isArray(evoGlobal) ? evoGlobal : (evoGlobal?.messages?.records || evoGlobal?.messages || []);
      if (Array.isArray(globalRecords) && globalRecords.length > 0) {
        globalRecords.forEach((msg: any) => {
          const rawJid = msg.key?.remoteJidAlt || msg.key?.remoteJid || msg.remoteJid || '';
          if (!rawJid || rawJid.includes('status@broadcast')) return;

          const msgPhone = sanitizePhoneNumber(rawJid.replace(/@.+$/, ''));
          if (arePhoneNumbersEqual(msgPhone, cleanPhone)) {
            const msgId = msg.key?.id || msg.id || `evo_${Date.now()}_${Math.random()}`;
            const isFromMe = !!msg.key?.fromMe;
            const parsed = extractMessageContent(msg);
            const ts = msg.messageTimestamp ? new Date(Number(msg.messageTimestamp) * 1000).toISOString() : (msg.createdAt || new Date().toISOString());

            messagesMap.set(msgId, {
              id: msgId,
              remote_jid: rawJid,
              from_me: isFromMe,
              text: parsed.text,
              media_url: parsed.mediaUrl,
              media_type: parsed.mediaType,
              media_filename: parsed.mediaFilename,
              media_duration: parsed.mediaDuration,
              media_size: parsed.mediaSize,
              timestamp: ts,
              status: isFromMe ? 'read' : 'delivered',
              sender_name: isFromMe ? 'Transcunha Logística' : (msg.pushName || 'Contato')
            });
          }
        });
      }
    }
  } catch (err) {
    console.warn('Evolution API global feed findMessages error:', err);
  }

  const rawList = Array.from(messagesMap.values()).sort((a, b) => {
    return new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
  });

  // Deduplicação inteligente de mensagens enviadas/recebidas
  const deduped: WhatsAppChatMessage[] = [];
  for (const msg of rawList) {
    const isDup = deduped.some((existing, idx) => {
      if (existing.from_me === msg.from_me) {
        const sameText = (existing.text || '').trim() === (msg.text || '').trim();
        const sameMedia = Boolean(existing.media_filename && existing.media_filename === msg.media_filename) || Boolean(existing.media_url && existing.media_url === msg.media_url);
        if (sameText || sameMedia) {
          const timeDiff = Math.abs(new Date(existing.timestamp).getTime() - new Date(msg.timestamp).getTime());
          if (timeDiff < 25000) {
            // Se o item novo tiver ID oficial da Evolution e o anterior for temporário, atualiza
            if ((msg.id.startsWith('3EB') || !msg.id.startsWith('wq_')) && existing.id.startsWith('wq_')) {
              deduped[idx] = msg;
            }
            return true;
          }
        }
      }
      return false;
    });

    if (!isDup) {
      deduped.push(msg);
    }
  }

  // Persiste no cache local para resiliência offline e carregamento instantâneo
  try {
    localStorage.setItem(`${STORAGE_CHAT_MSGS_KEY}_${cleanPhone}`, JSON.stringify(deduped));
  } catch { /* ignore quota */ }

  return deduped;
}

/**
 * Envia uma mensagem direta dentro do chat do WhatsApp
 */
export async function sendDirectChatMessage(params: {
  recipientPhone: string;
  recipientName?: string;
  senderName?: string;
  text: string;
  messageType?: WhatsAppMessageType;
  mediaUrl?: string;
  mediaFilename?: string;
  mediaDuration?: number;
}): Promise<WhatsAppChatMessage> {
  const cleanPhone = sanitizePhoneNumber(params.recipientPhone);
  const cfg = getGatewayConfig();
  const effectiveSenderName = params.senderName || 'Transcunha Logística';

  const finalMessageType: WhatsAppMessageType = params.messageType || (
    params.mediaUrl?.startsWith('data:audio') || params.mediaUrl?.match(/\.(mp3|ogg|wav|m4a|aac)$/i)
      ? 'audio'
      : (params.mediaUrl?.startsWith('data:image') || params.mediaFilename?.match(/\.(jpg|jpeg|png|webp|gif)$/i))
        ? 'image'
        : params.mediaUrl ? 'document' : 'text'
  );

  // Enfileira e dispara no gateway
  const queueItem = await enqueueWhatsAppMessage({
    recipientPhone: cleanPhone,
    recipientName: params.recipientName,
    messageType: finalMessageType,
    renderedBody: params.text,
    mediaUrl: params.mediaUrl,
    mediaFilename: params.mediaFilename
  });

  const officialId = queueItem.external_message_id || queueItem.id;

  const chatMessage: WhatsAppChatMessage = {
    id: officialId,
    remote_jid: `${cleanPhone}@s.whatsapp.net`,
    from_me: true,
    text: params.text,
    media_url: params.mediaUrl,
    media_type: finalMessageType,
    media_filename: params.mediaFilename,
    media_duration: params.mediaDuration,
    timestamp: new Date().toISOString(),
    status: queueItem.status || 'sent',
    sender_name: effectiveSenderName
  };

  // Salva no cache local de mensagens do contato
  try {
    const localStoreKey = `${STORAGE_CHAT_MSGS_KEY}_${cleanPhone}`;
    const existing = localStorage.getItem(localStoreKey);
    const msgs: WhatsAppChatMessage[] = existing ? JSON.parse(existing) : [];
    const isDup = msgs.some(m => m.id === chatMessage.id || (m.from_me && m.text === chatMessage.text && Math.abs(new Date(m.timestamp).getTime() - new Date(chatMessage.timestamp).getTime()) < 15000));
    if (!isDup) {
      msgs.push(chatMessage);
      localStorage.setItem(localStoreKey, JSON.stringify(msgs));
    }

    // Atualiza lista de conversas com a última mensagem
    const chatsStore = localStorage.getItem(STORAGE_CHATS_KEY);
    const chats: WhatsAppChat[] = chatsStore ? JSON.parse(chatsStore) : [];
    const chatIdx = chats.findIndex(c => sanitizePhoneNumber(c.phone_number) === cleanPhone);

    const updatedChat: WhatsAppChat = {
      id: chatIdx >= 0 ? chats[chatIdx].id : `chat_${cleanPhone}`,
      remote_jid: `${cleanPhone}@s.whatsapp.net`,
      phone_number: cleanPhone,
      name: params.recipientName || (chatIdx >= 0 ? chats[chatIdx].name : `Contato (${formatDisplayPhone(cleanPhone)})`),
      unread_count: 0,
      last_message: {
        id: chatMessage.id,
        text: params.text || (params.mediaFilename ? `[Arquivo: ${params.mediaFilename}]` : 'Mensagem enviada'),
        timestamp: chatMessage.timestamp,
        from_me: true,
        status: chatMessage.status
      },
      updated_at: chatMessage.timestamp
    };

    if (chatIdx >= 0) {
      chats[chatIdx] = updatedChat;
    } else {
      chats.unshift(updatedChat);
    }
    localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(chats));

    // Transmite a nova mensagem em tempo real para todos os outros usuários
    broadcastWhatsAppEvent('chat_message_sent', {
      message: chatMessage,
      chat: updatedChat
    });
  } catch (err) {
    console.warn('Erro ao atualizar cache local de mensagens:', err);
  }

  return chatMessage;
}

/**
 * Cria ou obtém uma conversa para um número de telefone informado
 */
export async function createOrGetChat(phoneNumber: string, name?: string): Promise<WhatsAppChat> {
  const cleanPhone = sanitizePhoneNumber(phoneNumber);
  const chats = await getWhatsAppChats();
  const existing = chats.find(c => sanitizePhoneNumber(c.phone_number) === cleanPhone);

  if (existing) {
    return existing;
  }

  const newChat: WhatsAppChat = {
    id: `chat_${cleanPhone}`,
    remote_jid: `${cleanPhone}@s.whatsapp.net`,
    phone_number: cleanPhone,
    name: name || `Motorista (${formatDisplayPhone(cleanPhone)})`,
    unread_count: 0,
    last_message: {
      text: 'Conversa iniciada',
      timestamp: new Date().toISOString(),
      from_me: true,
      status: 'pending'
    },
    updated_at: new Date().toISOString()
  };

  const updatedChats = [newChat, ...chats];
  localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(updatedChats));

  // Transmite criação do novo chat em tempo real para todos os usuários
  broadcastWhatsAppEvent('chat_created', { chat: newChat });

  return newChat;
}

/**
 * Remove uma conversa do histórico
 */
export async function deleteWhatsAppChat(chatPhoneOrJid: string): Promise<void> {
  const cleanPhone = sanitizePhoneNumber(chatPhoneOrJid.replace(/@.+$/, ''));
  const chats = await getWhatsAppChats();
  const filtered = chats.filter(c => sanitizePhoneNumber(c.phone_number) !== cleanPhone);
  localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(filtered));
  localStorage.removeItem(`${STORAGE_CHAT_MSGS_KEY}_${cleanPhone}`);

  // Transmite exclusão em tempo real para todos os usuários
  broadcastWhatsAppEvent('chat_deleted', { phoneNumber: cleanPhone });
}

/**
 * Solicita código de pareamento numérico (Pairing Code de 8 dígitos) para QUALQUER número informado
 */
export async function requestPairingCode(phoneNumber: string): Promise<{ code: string; success: boolean; message?: string }> {
  const cfg = await ensureGatewayConfig();
  const cleanPhone = sanitizePhoneNumber(phoneNumber);
  if (!cleanPhone || cleanPhone.length < 12) {
    return {
      code: '',
      success: false,
      message: 'Informe um número de WhatsApp válido com DDD (ex.: 35 99999-9999).'
    };
  }

  const extractPairingCode = (data: any): string | null => {
    if (!data) return null;
    if (typeof data?.pairingCode === 'string' && data.pairingCode.trim().length > 0) {
      return data.pairingCode.trim();
    }
    if (typeof data?.code === 'string' && !data.code.includes('@') && !data.code.startsWith('data:') && data.code.trim().length <= 15) {
      return data.code.trim();
    }
    if (typeof data?.qrcode?.code === 'string' && !data.qrcode.code.includes('@') && data.qrcode.code.trim().length <= 15) {
      return data.qrcode.code.trim();
    }
    return null;
  };

  try {
    // 0. Garante que a instância exista antes de solicitar o pairing code
    const stateCheck = await fetchEvolution(`/instance/connectionState/${cfg.instanceName}`, { method: 'GET' }, cfg).catch(() => null);
    if (!stateCheck || stateCheck.status === 404) {
      await fetchEvolution('/instance/create', {
        method: 'POST',
        body: JSON.stringify({
          instanceName: cfg.instanceName,
          number: cleanPhone,
          qrcode: true,
          integration: 'WHATSAPP-BAILEYS'
        })
      }, cfg).catch(() => null);
      configureInstanceWebhook().catch(() => null);
      await new Promise(r => setTimeout(r, 700));
    }

    // 1. Tenta via endpoint GET /instance/connect/:instance?number=...
    const res = await fetchEvolution(`/instance/connect/${cfg.instanceName}?number=${cleanPhone}`, {
      method: 'GET'
    }, cfg).catch(() => null);

    if (res && res.ok) {
      const data = await res.json().catch(() => ({}));
      const code = extractPairingCode(data);
      if (code) {
        return { code, success: true };
      }
    }

    // 2. Se o Baileys estava em loop de QR Code e retornou pairingCode nulo, faz logout defensivo e reconecta com o número
    await fetchEvolution(`/instance/logout/${cfg.instanceName}`, {
      method: 'DELETE'
    }, cfg).catch(() => null);

    await new Promise(r => setTimeout(r, 700));

    const retryRes = await fetchEvolution(`/instance/connect/${cfg.instanceName}?number=${cleanPhone}`, {
      method: 'GET'
    }, cfg).catch(() => null);

    if (retryRes && retryRes.ok) {
      const retryData = await retryRes.json().catch(() => ({}));
      const code = extractPairingCode(retryData);
      if (code) {
        return { code, success: true };
      }
    }

    // 3. Fallback POST /instance/connect/:instance com body JSON
    const postRes = await fetchEvolution(`/instance/connect/${cfg.instanceName}`, {
      method: 'POST',
      body: JSON.stringify({ number: cleanPhone })
    }, cfg).catch(() => null);

    if (postRes && postRes.ok) {
      const postData = await postRes.json().catch(() => ({}));
      const code = extractPairingCode(postData);
      if (code) {
        return { code, success: true };
      }
    }
  } catch (err: any) {
    console.warn('[Evolution API] Erro ao solicitar pairing code:', err);
  }

  return {
    code: '',
    success: false,
    message: cfg.url
      ? `O servidor Evolution API (${cfg.url}) não retornou o código de pareamento. Verifique se o servidor na Oracle Cloud está online.`
      : 'Configure primeiro a URL e a API Key do servidor Evolution API (Oracle Cloud) em "Configurar Servidor".'
  };
}

/**
 * Desconecta e encerra a sessão da instância no WhatsApp
 */
export async function disconnectWhatsAppInstance(): Promise<void> {
  const cfg = getGatewayConfig();
  try {
    await fetchEvolution(`/instance/logout/${cfg.instanceName}`, {
      method: 'DELETE'
    }).catch(() => null);
  } catch (err) {
    console.warn('Erro ao deslogar da Evolution API:', err);
  }

  const current = await getWhatsAppInstance();
  const updated: WhatsAppInstance = {
    ...current,
    status: 'disconnected',
    qr_code_base64: undefined,
    phone_number: undefined,
    updated_at: new Date().toISOString()
  };
  await saveWhatsAppInstance(updated);
}



