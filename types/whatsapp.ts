export type WhatsAppConnectionStatus = 
  | 'disconnected' 
  | 'connecting' 
  | 'qrcode' 
  | 'connected' 
  | 'banned';

export type WhatsAppMessageType = 'text' | 'image' | 'document' | 'audio' | 'video' | 'sticker';

export type WhatsAppQueueStatus = 
  | 'pending' 
  | 'processing' 
  | 'sent' 
  | 'delivered' 
  | 'read' 
  | 'failed' 
  | 'cancelled';

export type WhatsAppAttachmentType = 
  | 'none' 
  | 'fixed_file' 
  | 'dynamic_cte' 
  | 'dynamic_contract' 
  | 'dynamic_voucher' 
  | 'custom_url';

export type WhatsAppTriggerEvent = 
  | 'shipment.created'          // Nova Carga / Embarque Criado
  | 'shipment.assigned'         // Motorista Atribuído à Carga
  | 'shipment.risk_pending'     // Gatilho 1: Aguardando Cadastro e Seguradora (Homologação)
  | 'shipment.risk_approved'    // Gatilho 2: Aguardando Carregamento (Cadastro e Risco Liberados)
  | 'shipment.fiscal_emitted'   // Gatilho 3: Saída de Aguardando Fiscal para Aguardando Adiantamento
  | 'shipment.loading_order'    // Ordem de Carregamento Emitida
  | 'shipment.advance_paid'     // Gatilho 4: Avanço do Aguardando Adiantamento (Comprovante)
  | 'shipment.in_transit'       // Gatilho 5A: Aguardando Agendamento / Troca de NF-e
  | 'shipment.awaiting_discharge' // Gatilho 5B: Aguardando Descarga
  | 'shipment.cte_emitted'      // CT-e Autorizado pela SEFAZ
  | 'shipment.delivered'        // Carga Descarregada / Comprovante Entregue
  | 'shipment.balance_paid'     // Gatilho 6: Aguardando Saldo -> Finalizado (Saldo e Agradecimento)
  | 'risk.reproved'             // Aviso de Reprovação no Gerenciamento de Risco
  | 'custom.manual';            // Disparo Manual / Avulso

export interface WhatsAppInstance {
  id: string;
  name: string;
  instance_key: string;
  phone_number?: string;
  profile_name?: string;
  profile_pic_url?: string;
  gateway_url?: string;
  status: WhatsAppConnectionStatus;
  qr_code_base64?: string;
  battery_level?: number;
  is_plugged?: boolean;
  api_token: string;
  webhook_url?: string;
  last_connected_at?: string;
  last_disconnected_at?: string;
  last_heartbeat_at?: string;
  connection_error?: string;
  auto_reconnect?: boolean;
  /** @deprecated Mantido apenas por compatibilidade de leitura; o sistema agora usa sempre o status real do Gateway */
  always_online_mode?: boolean;
  created_at: string;
  updated_at: string;
}

export type WhatsAppAutomationModule = 'shipments' | 'loads' | 'risk' | 'financial' | 'custom';

export type WhatsAppRecipientMode = 'driver' | 'client' | 'whatsapp_group' | 'fixed_phones' | 'driver_and_group';

export interface WhatsAppAutomationRule {
  id: string;
  name: string;
  description?: string;
  is_active: boolean;
  module: WhatsAppAutomationModule;
  trigger_event: WhatsAppTriggerEvent;
  /** Nome da instância remetente; vazio/undefined = usa o WhatsApp principal conectado */
  instance_key?: string;
  template_id?: string;
  recipient_mode: WhatsAppRecipientMode;
  /** Lista vazia = todas as filiais; preenchida = dispara apenas para essas filiais */
  scope_branch_ids: string[];
  /** Lista vazia = todos os clientes; preenchida = dispara apenas para esses clientes */
  scope_client_ids: string[];
  /** Lista vazia = todas as origens; preenchida = dispara apenas para origens/locais que correspondam */
  scope_origins: string[];
  /** Lista vazia = todos os destinos; preenchida = dispara apenas para destinos/locais que correspondam */
  scope_destinations: string[];
  send_attachments: boolean;
  delay_seconds: number;
  created_at: string;
  updated_at: string;
}


export interface WhatsAppTemplateTag {
  tag: string;
  label: string;
  example: string;
  description: string;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  trigger_event: WhatsAppTriggerEvent;
  description?: string;
  body_text: string;
  available_tags: WhatsAppTemplateTag[];
  attachment_type: WhatsAppAttachmentType;
  fixed_attachment_url?: string;
  default_filename?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppQueueItem {
  id: string;
  instance_id?: string;
  instance_key?: string;
  rule_id?: string;
  template_id?: string;
  template_ref?: string;
  shipment_id?: string;
  shipment_ref?: string;
  driver_id?: string;
  recipient_phone: string;
  recipient_name?: string;
  phone_number?: string;
  message_type: WhatsAppMessageType;
  rendered_body: string;
  message_body?: string;
  media_url?: string;
  media_filename?: string;
  media_caption?: string;
  status: WhatsAppQueueStatus;
  attempts: number;
  max_attempts: number;
  retry_count?: number;
  metadata?: Record<string, any>;
  scheduled_for: string;
  sent_at?: string;
  error_message?: string;
  external_message_id?: string;
  idempotency_key?: string;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppMessageLog {
  id: string;
  queue_id: string;
  event_type: 'enqueued' | 'dispatch_attempt' | 'ack_delivery' | 'ack_read' | 'failed' | 'retry';
  payload?: any;
  created_at: string;
}

export interface WhatsAppChatMessage {
  id: string;
  chat_id?: string;
  remote_jid: string;
  from_me: boolean;
  text: string;
  media_url?: string;
  media_type?: WhatsAppMessageType;
  media_filename?: string;
  media_duration?: number;
  media_size?: string;
  timestamp: string;
  status: WhatsAppQueueStatus;
  sender_name?: string;
}

export interface WhatsAppChat {
  id: string;
  remote_jid: string;
  phone_number: string;
  name: string;
  push_name?: string;
  profile_pic_url?: string;
  unread_count?: number;
  last_message?: {
    id?: string;
    text?: string;
    timestamp: string;
    from_me: boolean;
    status?: WhatsAppQueueStatus;
  };
  is_group?: boolean;
  updated_at: string;
}

