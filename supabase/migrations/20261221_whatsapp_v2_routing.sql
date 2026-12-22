-- =====================================================================
-- MIGRAÇÃO: 20261221_whatsapp_v2_routing.sql
-- Descrição:
--   1. Corrige políticas RLS das tabelas de WhatsApp para funcionar com
--      o modelo de autenticação do sistema Transcunha (compatível com contracts).
--   2. Evolui whatsapp_instances para armazenar perfil/número real,
--      heartbeat e erro real de conexão (sem falsos positivos).
--   3. Adiciona colunas TEXT compatíveis (shipment_ref, template_ref,
--      instance_key, rule_id, metadata) em whatsapp_messages_queue.
--   4. Cria tabela whatsapp_automation_rules para configurar os locais,
--      filiais, clientes, origens/destinos e etapas de disparo automático.
-- =====================================================================

-- 1. Evolução da tabela whatsapp_instances
ALTER TABLE public.whatsapp_instances
  ADD COLUMN IF NOT EXISTS profile_name TEXT,
  ADD COLUMN IF NOT EXISTS profile_pic_url TEXT,
  ADD COLUMN IF NOT EXISTS gateway_url TEXT,
  ADD COLUMN IF NOT EXISTS auto_reconnect BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS connection_error TEXT;

-- 2. Evolução da tabela whatsapp_messages_queue (aceita IDs texto do app sem erro de UUID)
ALTER TABLE public.whatsapp_messages_queue
  ADD COLUMN IF NOT EXISTS shipment_ref TEXT,
  ADD COLUMN IF NOT EXISTS template_ref TEXT,
  ADD COLUMN IF NOT EXISTS instance_key TEXT,
  ADD COLUMN IF NOT EXISTS rule_id TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

-- Permitir sticker no constraint de message_type se existir
DO $$
BEGIN
  ALTER TABLE public.whatsapp_messages_queue
    DROP CONSTRAINT IF EXISTS whatsapp_messages_queue_message_type_check;
  ALTER TABLE public.whatsapp_messages_queue
    ADD CONSTRAINT whatsapp_messages_queue_message_type_check
    CHECK (message_type IN ('text', 'image', 'document', 'audio', 'video', 'sticker'));
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_wa_queue_external_id ON public.whatsapp_messages_queue(external_message_id);
CREATE INDEX IF NOT EXISTS idx_wa_queue_shipment_ref ON public.whatsapp_messages_queue(shipment_ref);
CREATE INDEX IF NOT EXISTS idx_wa_queue_instance_key ON public.whatsapp_messages_queue(instance_key);

-- 3. Correção de RLS nas tabelas existentes do WhatsApp (remove trava TO authenticated)
DO $$
BEGIN
  DROP POLICY IF EXISTS "wa_instances_all" ON public.whatsapp_instances;
  CREATE POLICY "wa_instances_all" ON public.whatsapp_instances FOR ALL USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "wa_templates_all" ON public.whatsapp_templates;
  CREATE POLICY "wa_templates_all" ON public.whatsapp_templates FOR ALL USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "wa_queue_all" ON public.whatsapp_messages_queue;
  CREATE POLICY "wa_queue_all" ON public.whatsapp_messages_queue FOR ALL USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "wa_logs_all" ON public.whatsapp_message_logs;
  CREATE POLICY "wa_logs_all" ON public.whatsapp_message_logs FOR ALL USING (true) WITH CHECK (true);
END $$;

-- 4. Nova tabela: whatsapp_automation_rules (Configuração de Locais e Etapas de Envio Automático)
CREATE TABLE IF NOT EXISTS public.whatsapp_automation_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  module TEXT NOT NULL DEFAULT 'shipments'
    CHECK (module IN ('shipments', 'loads', 'risk', 'financial', 'custom')),
  trigger_event TEXT NOT NULL,
  instance_key TEXT,
  template_id TEXT,
  recipient_mode TEXT NOT NULL DEFAULT 'driver'
    CHECK (recipient_mode IN ('driver', 'client', 'whatsapp_group', 'fixed_phones', 'driver_and_group')),
  scope_branch_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  scope_client_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  scope_origins JSONB NOT NULL DEFAULT '[]'::jsonb,
  scope_destinations JSONB NOT NULL DEFAULT '[]'::jsonb,
  send_attachments BOOLEAN NOT NULL DEFAULT true,
  delay_seconds INTEGER NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_rules_trigger ON public.whatsapp_automation_rules(trigger_event);
CREATE INDEX IF NOT EXISTS idx_wa_rules_active ON public.whatsapp_automation_rules(is_active);

ALTER TABLE public.whatsapp_automation_rules ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  DROP POLICY IF EXISTS "wa_rules_all" ON public.whatsapp_automation_rules;
  CREATE POLICY "wa_rules_all" ON public.whatsapp_automation_rules FOR ALL USING (true) WITH CHECK (true);
END $$;

-- 5. Seeds iniciais das 6 réguas automáticas operacionais (todas configuráveis por filial/cliente/origem/destino)
INSERT INTO public.whatsapp_automation_rules
  (id, name, description, is_active, module, trigger_event, template_id, recipient_mode, send_attachments, delay_seconds)
VALUES
  (
    'rule_gate_1_risk_pending',
    'Gatilho 1 — Aguardando Cadastro e Seguradora',
    'Avisa o motorista quando o cadastro e análise de risco (GR/seguradora) são iniciados.',
    true, 'shipments', 'shipment.risk_pending', 'tpl_gate_1_risk_pending', 'driver', false, 2
  ),
  (
    'rule_gate_2_risk_approved',
    'Gatilho 2 — Liberado para Carregamento',
    'Envia dados completos do local de coleta, endereço e janela assim que o cadastro/GR é aprovado.',
    true, 'shipments', 'shipment.risk_approved', 'tpl_gate_2_risk_approved', 'driver', false, 2
  ),
  (
    'rule_gate_3_fiscal_emitted',
    'Gatilho 3 — Emissão Fiscal & Documentos de Viagem',
    'Dispara CT-e, MDF-e, NF-e, Carta Frete e Agendamento em PDF para o motorista.',
    true, 'shipments', 'shipment.fiscal_emitted', 'tpl_gate_3_fiscal_emitted', 'driver', true, 2
  ),
  (
    'rule_gate_4_advance_paid',
    'Gatilho 4 — Comprovante de Adiantamento',
    'Envia aviso e comprovante bancário assim que o adiantamento do frete é pago.',
    true, 'shipments', 'shipment.advance_paid', 'tpl_gate_4_advance_paid', 'driver', true, 2
  ),
  (
    'rule_gate_5a_in_transit',
    'Gatilho 5A — Agendamento ou Troca de NF-e',
    'Notifica o motorista sobre o andamento de agendamento/troca de nota fiscal durante a rota.',
    true, 'shipments', 'shipment.in_transit', 'tpl_gate_5a_in_transit', 'driver', false, 2
  ),
  (
    'rule_gate_5b_awaiting_discharge',
    'Gatilho 5B — Aguardando Descarga & Canhoto',
    'Informa o local de descarga/destinatário e lembra de colher o canhoto assinado.',
    true, 'shipments', 'shipment.awaiting_discharge', 'tpl_gate_5b_awaiting_discharge', 'driver', false, 2
  ),
  (
    'rule_gate_6_balance_paid',
    'Gatilho 6 — Quitação de Saldo & Finalização',
    'Envia o comprovante de saldo final e agradecimento ao finalizar o embarque.',
    true, 'shipments', 'shipment.balance_paid', 'tpl_gate_6_balance_paid', 'driver', true, 2
  )
ON CONFLICT (id) DO NOTHING;
