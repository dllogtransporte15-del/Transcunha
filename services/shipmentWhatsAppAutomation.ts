import { Shipment, Cargo, Client, Driver, User, ShipmentStatus } from '../types';
import { WhatsAppTemplate, WhatsAppTriggerEvent, WhatsAppAutomationRule } from '../types/whatsapp';
import {
  normalizeDocumentUrl,
  isDocumentMetadataKey,
  getShipmentAdvanceProofUrl,
  getShipmentBalanceProofUrl,
} from '../utils/documentViewer';
import { 
  getWhatsAppTemplates, 
  getWhatsAppAutomationRules,
  getWhatsAppInstance,
  hydrateGatewayConfigFromCloud,
  enqueueAndDispatchMessage, 
  sanitizePhoneNumber,
  sanitizeWhatsAppLocalContact,
  appendTranscunhaAppFooter,
  TRANSCUNHA_APP_DOWNLOAD_URL
} from './whatsappService';

export type ShipmentWhatsAppTriggerType = 
  | 'risk_pending'      // Gatilho 1: Aguardando Cadastro e Seguradora (Homologação)
  | 'risk_approved'     // Gatilho 2: Aguardando Carregamento (Cadastro e Risco Liberados)
  | 'fiscal_emitted'    // Gatilho 3: Saída de Aguardando Fiscal para Aguardando Adiantamento (Envio de Documentação)
  | 'advance_paid'      // Gatilho 4: Avanço do Aguardando Adiantamento (Comprovante de Adiantamento)
  | 'in_transit'        // Gatilho 5A: Aguardando Agendamento / Troca de NF-e
  | 'awaiting_discharge'// Gatilho 5B: Aguardando Descarga
  | 'balance_paid';     // Gatilho 6: Aguardando Saldo -> Finalizado (Comprovante de Saldo e Agradecimento)

export interface ShipmentAutomationContext {
  shipment: Shipment;
  cargo?: Cargo | null;
  client?: Client | null;
  driver?: Driver | null;
  drivers?: Driver[];
  user?: User | null;
  previousStatus?: ShipmentStatus;
  targetStatus?: ShipmentStatus;
  newUploadedDocuments?: Record<string, string[]>;
  isManualResend?: boolean;
}

/**
 * Mapa oficial de todas as etapas que possuem disparo de WhatsApp Automático
 * (compartilhado entre a linha do tempo do embarque e o motor de transição de status).
 */
export const STAGE_TRIGGER_MAP: Partial<Record<ShipmentStatus, ShipmentWhatsAppTriggerType>> = {
  [ShipmentStatus.PreCadastro]: 'risk_pending',
  [ShipmentStatus.AguardandoSeguradora]: 'risk_pending',
  [ShipmentStatus.AguardandoCarregamento]: 'risk_approved',
  [ShipmentStatus.AguardandoFiscal]: 'fiscal_emitted',
  [ShipmentStatus.AguardandoAdiantamento]: 'advance_paid',
  [ShipmentStatus.AguardandoAgendamento]: 'in_transit',
  [ShipmentStatus.AguardandoDescarga]: 'awaiting_discharge',
  [ShipmentStatus.AguardandoPagamentoSaldo]: 'balance_paid',
  [ShipmentStatus.Finalizado]: 'balance_paid',
};

const SHIPMENT_STAGE_ORDER: Partial<Record<ShipmentStatus, number>> = {
  [ShipmentStatus.PreCadastro]: 1,
  [ShipmentStatus.AguardandoSeguradora]: 2,
  [ShipmentStatus.AguardandoCarregamento]: 3,
  [ShipmentStatus.AguardandoNota]: 4,
  [ShipmentStatus.AguardandoFiscal]: 5,
  [ShipmentStatus.AguardandoAdiantamento]: 6,
  [ShipmentStatus.AguardandoAgendamento]: 7,
  [ShipmentStatus.AguardandoDescarga]: 8,
  [ShipmentStatus.ValidacaoTicket]: 9,
  [ShipmentStatus.AguardandoPagamentoSaldo]: 10,
  [ShipmentStatus.Finalizado]: 11,
};

/**
 * Resolve TODOS os gatilhos automáticos de WhatsApp que devem disparar na transição
 * `previousStatus` -> `nextStatus`:
 * - Nunca dispara em cancelamentos ou reversões para trás;
 * - Dispara gatilhos de saída de etapa documental/pagamento (`AguardandoFiscal` -> `fiscal_emitted`,
 *   `AguardandoAdiantamento` -> `advance_paid`) quando o embarque avança;
 * - Dispara gatilho de entrada para qualquer status destino que possua disparo configurado
 *   (`PreCadastro`, `AguardandoSeguradora`, `AguardandoCarregamento`, `AguardandoAgendamento`,
 *   `AguardandoDescarga`, `Finalizado`).
 */
export function resolveTriggersForStatusTransition(
  previousStatus: ShipmentStatus | undefined,
  nextStatus: ShipmentStatus
): ShipmentWhatsAppTriggerType[] {
  if (!nextStatus || nextStatus === ShipmentStatus.Cancelado) return [];
  if (previousStatus && previousStatus === nextStatus) return [];

  // Ignora reversões para etapas anteriores para não reenviar mensagens em estornos
  if (previousStatus) {
    const prevOrder = SHIPMENT_STAGE_ORDER[previousStatus];
    const nextOrder = SHIPMENT_STAGE_ORDER[nextStatus];
    if (prevOrder !== undefined && nextOrder !== undefined && nextOrder < prevOrder) {
      return [];
    }
  }

  const triggers: ShipmentWhatsAppTriggerType[] = [];

  // 1. Gatilhos de saída (documentos fiscais emitidos / comprovante de adiantamento anexado)
  if (previousStatus === ShipmentStatus.AguardandoFiscal) {
    triggers.push('fiscal_emitted');
  }
  if (previousStatus === ShipmentStatus.AguardandoAdiantamento) {
    triggers.push('advance_paid');
  }

  // 2. Gatilhos de entrada no novo status (todos os status com disparo configurado)
  switch (nextStatus) {
    case ShipmentStatus.PreCadastro:
    case ShipmentStatus.AguardandoSeguradora:
      triggers.push('risk_pending');
      break;
    case ShipmentStatus.AguardandoCarregamento:
      triggers.push('risk_approved');
      break;
    case ShipmentStatus.AguardandoAgendamento:
      triggers.push('in_transit');
      break;
    case ShipmentStatus.AguardandoDescarga:
      triggers.push('awaiting_discharge');
      break;
    case ShipmentStatus.Finalizado:
      triggers.push('balance_paid');
      break;
    default:
      break;
  }

  return Array.from(new Set(triggers));
}

export interface TriggerAttachment {
  url: string;
  filename: string;
  label: string;
  documentType: string;
}

/**
 * Templates padrão oficiais dos 6 gatilhos operacionais do WhatsApp
 */
export const SHIPMENT_TRIGGER_TEMPLATES: Record<ShipmentWhatsAppTriggerType, {
  name: string;
  triggerEvent: WhatsAppTriggerEvent;
  bodyText: string;
}> = {
  risk_pending: {
    name: 'Gatilho 1 - Aguardando Cadastro e Seguradora',
    triggerEvent: 'shipment.risk_pending',
    bodyText: 
`Olá, {{nome_motorista}}! Tudo bem? 🚛

Seu cadastro para a viagem de {{origem}} com destino a {{destino}} foi iniciado com sucesso!

Neste momento, seus dados e os do veículo estão em processo de validação cadastral e homologação junto à gerenciadora de risco / seguradora.

Assim que obtivermos o retorno e a liberação, você receberá a confirmação por aqui. Qualquer dúvida ou documento pendente, entraremos em contato.`
  },
  risk_approved: {
    name: 'Gatilho 2 - Aguardando Carregamento (Liberado)',
    triggerEvent: 'shipment.risk_approved',
    bodyText: 
`Boas notícias, {{nome_motorista}}! ✅

Seu cadastro e liberação de risco foram APROVADOS! Você já está liberado para seguir ao local de carregamento.

📍 Dados do Carregamento:
• Local / Embarcador: {{nome_embarcador}}
• Endereço: {{endereco_carregamento}}
• Data / Janela: {{data_horario_carregamento}}

Por favor, nos mantenha informados sobre a sua chegada e o início do carregamento. Boa viagem até o ponto de coleta!`
  },
  fiscal_emitted: {
    name: 'Gatilho 3 - Emissão Fiscal e Documentos de Viagem',
    triggerEvent: 'shipment.fiscal_emitted',
    bodyText: 
`{{nome_motorista}}, seu embarque foi faturado e emitido fiscalmente! 📄📦

Seguem em anexo todos os documentos oficiais da sua viagem:
• CT-e (Conhecimento de Transporte)
• MDF-e (Manifesto)
• NF-e (Nota Fiscal)
• Carta Frete
{{#if agendamento}}• Comprovante de Agendamento{{/if}}

Por favor, baixe e confira os arquivos anexados acima. O processo de pagamento do seu adiantamento já está em andamento no setor financeiro.`
  },
  advance_paid: {
    name: 'Gatilho 4 - Comprovante de Adiantamento',
    triggerEvent: 'shipment.advance_paid',
    bodyText: 
`Adiantamento realizado com sucesso, {{nome_motorista}}! 💵✅

O pagamento referente ao adiantamento do seu frete já foi efetuado e o comprovante segue em anexo nesta mensagem.

📋 Dados do Adiantamento:
• Embarque: #{{numero_carga}}
• Rota: {{origem}} → {{destino}}
• Veículo: {{placa_veiculo}}
• Valor do Adiantamento: R$ {{valor_adiantamento}}

Seu embarque agora está atualizado e pronto para seguir viagem. Dirija com cuidado e nos mantenha informados sobre o seu trajeto!`
  },
  in_transit: {
    name: 'Gatilho 5A - Em Trânsito / Agendamento / Troca de NF-e',
    triggerEvent: 'shipment.in_transit',
    bodyText: 
`Olá, {{nome_motorista}}! 📋

Sua viagem está em andamento. Estamos acompanhando a programação:
• Status atual: {{status_atual}}
• Previsão: Nossa equipe está alinhando os detalhes operacionais e enviaremos qualquer atualização imediatamente por aqui.

Se precisar de algum suporte durante a rota, estamos à disposição.`
  },
  awaiting_discharge: {
    name: 'Gatilho 5B - Aguardando Descarga & Canhoto',
    triggerEvent: 'shipment.awaiting_discharge',
    bodyText: 
`Olá, {{nome_motorista}}! 🏁

Você está na etapa de entrega/descarga:
📍 Local de Descarga: {{local_descarga}}
• Destinatário: {{destinatario}}

⚠️ Lembrete importante: Assim que a descarga for concluída, não se esqueça de colher o canhoto/ticket de pesagem assinado e carimbado e enviar a foto pelo nosso aplicativo para liberação do saldo.`
  },
  balance_paid: {
    name: 'Gatilho 6 - Conclusão de Viagem e Saldo Quitado',
    triggerEvent: 'shipment.balance_paid',
    bodyText: 
`Tudo certo, {{nome_motorista}}! Viagem concluída com sucesso! 🏁🎉

O pagamento do SALDO final do seu frete já foi creditado na sua conta cadastrada. O comprovante bancário segue em anexo.

Agradecemos imensamente pela parceria, profissionalismo e dedicação durante todo o transporte. É um prazer rodar com você!

Assim que estiver disponível para novos carregamentos, entre em contato com a nossa equipe de logística para conferirmos as melhores ofertas de frete para o seu retorno.

Até a próxima e boa viagem! 🚛🤝`
  }
};

/**
 * Extrai o primeiro nome do motorista de forma elegante
 */
export function extractFirstName(fullName?: string): string {
  if (!fullName) return 'Motorista';
  const trimmed = fullName.trim();
  const first = trimmed.split(/\s+/)[0];
  if (!first) return 'Motorista';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/**
 * Formata a data e horário de carregamento para exibição
 */
export function formatLoadingWindow(scheduledDate?: string, scheduledTime?: string): string {
  if (!scheduledDate) return 'A combinar';
  const parts = scheduledDate.split('-');
  const dateStr = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : scheduledDate;
  if (scheduledTime && scheduledTime.trim()) {
    return `${dateStr} às ${scheduledTime.trim()}`;
  }
  return dateStr;
}

/**
 * Localiza o número de telefone válido do motorista
 */
export function resolveDriverWhatsApp(
  shipment: Shipment, 
  driver?: Driver | null, 
  driversList?: Driver[]
): { rawPhone: string; cleanPhone: string; driverName: string } | null {
  let rawPhone = '';

  // 1. Tenta pegar direto do objeto driver fornecido
  if (driver && (driver.phone || (driver as any).whatsapp)) {
    rawPhone = (driver as any).whatsapp || driver.phone;
  }

  // 2. Se não achou, procura na lista de motoristas por CPF ou Nome
  if (!rawPhone && driversList && driversList.length > 0) {
    const cleanCpf = (shipment.driverCpf || '').replace(/\D/g, '');
    const cleanName = (shipment.driverName || '').trim().toLowerCase();
    
    const matched = driversList.find(d => {
      const dCpf = (d.cpf || '').replace(/\D/g, '');
      const dName = (d.name || '').trim().toLowerCase();
      if (cleanCpf && dCpf && cleanCpf === dCpf) return true;
      if (cleanName && dName && cleanName === dName) return true;
      return false;
    });

    if (matched && (matched.phone || (matched as any).whatsapp)) {
      rawPhone = (matched as any).whatsapp || matched.phone;
    }
  }

  // 3. Fallback para driverContact do shipment
  if (!rawPhone && shipment.driverContact) {
    rawPhone = shipment.driverContact;
  }

  const cleanPhone = sanitizePhoneNumber(rawPhone);
  // Requer ao menos DDI + DDD + número (12 a 13 dígitos no Brasil)
  if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 10) {
    return null;
  }

  return {
    rawPhone,
    cleanPhone,
    driverName: shipment.driverName || driver?.name || 'Motorista'
  };
}

/**
 * Extrai e normaliza URLs reais de um valor salvo em shipment.documents
 * (suporta URL pública, data:, blob:, caminho relativo do Supabase Storage ou objeto/array)
 */
function extractDocUrls(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) {
    const urls: string[] = [];
    for (const item of val) {
      const normalized = normalizeDocumentUrl(item);
      if (normalized) urls.push(normalized);
    }
    return urls;
  }
  const normalized = normalizeDocumentUrl(val);
  return normalized ? [normalized] : [];
}

function stripAccentsLower(str: string): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function detectAttachmentExtension(url: string): string {
  const lower = String(url || '').toLowerCase();
  if (lower.startsWith('data:application/pdf')) return 'pdf';
  if (lower.startsWith('data:image/jpeg') || lower.startsWith('data:image/jpg')) return 'jpg';
  if (lower.startsWith('data:image/png')) return 'png';
  if (lower.startsWith('data:image/webp')) return 'webp';
  const cleanPath = lower.split('?')[0].split('#')[0];
  if (cleanPath.endsWith('.pdf')) return 'pdf';
  if (cleanPath.endsWith('.jpeg')) return 'jpeg';
  if (cleanPath.endsWith('.jpg')) return 'jpg';
  if (cleanPath.endsWith('.png')) return 'png';
  if (cleanPath.endsWith('.webp')) return 'webp';
  return 'pdf';
}

/**
 * Localiza os arquivos anexados correspondentes a cada gatilho
 */
export function resolveTriggerAttachments(
  trigger: ShipmentWhatsAppTriggerType, 
  context: ShipmentAutomationContext
): TriggerAttachment[] {
  const { shipment, newUploadedDocuments } = context;
  const docs = { ...(shipment.documents || {}), ...(newUploadedDocuments || {}) };
  const attachments: TriggerAttachment[] = [];

  const findUrlsByKeys = (possibleKeys: string[]): string[] => {
    const urls: string[] = [];
    for (const key of Object.keys(docs)) {
      if (isDocumentMetadataKey(key)) continue;
      const lowerKey = stripAccentsLower(key);
      const match = possibleKeys.some(pk => lowerKey.includes(stripAccentsLower(pk)));
      if (match) {
        urls.push(...extractDocUrls(docs[key]));
      }
    }
    return Array.from(new Set(urls));
  };

  if (trigger === 'fiscal_emitted') {
    // 1. CT-e
    const cteUrls = findUrlsByKeys(['ct-e', 'cte', 'dacte', 'conhecimento']);
    if (cteUrls.length > 0) {
      cteUrls.forEach((url, i) => {
        attachments.push({
          url,
          filename: `CTE_${shipment.cteNumber || shipment.id}${i > 0 ? `_${i + 1}` : ''}.pdf`,
          label: 'CT-e (Conhecimento de Transporte)',
          documentType: 'CT-e'
        });
      });
    }

    // 2. MDF-e
    const mdfeUrls = findUrlsByKeys(['mdf-e', 'mdfe', 'manifesto']);
    if (mdfeUrls.length > 0) {
      mdfeUrls.forEach((url, i) => {
        attachments.push({
          url,
          filename: `MDFE_${shipment.mdfeNumber || shipment.id}${i > 0 ? `_${i + 1}` : ''}.pdf`,
          label: 'MDF-e (Manifesto Eletrônico)',
          documentType: 'MDF-e'
        });
      });
    }

    // 3. NF-e
    const nfeUrls = findUrlsByKeys(['nota fiscal', 'nf-e', 'nfe', 'danfe']);
    if (nfeUrls.length > 0) {
      nfeUrls.forEach((url, i) => {
        attachments.push({
          url,
          filename: `NFE_${shipment.nfeNumber || shipment.id}${i > 0 ? `_${i + 1}` : ''}.pdf`,
          label: 'NF-e (Nota Fiscal Eletrônica)',
          documentType: 'NF-e'
        });
      });
    }

    // 4. Carta Frete / Contrato
    const cartaFreteUrls = findUrlsByKeys(['carta frete', 'cartafrete', 'contrato de transporte', 'contrato']);
    if (cartaFreteUrls.length > 0) {
      cartaFreteUrls.forEach((url, i) => {
        attachments.push({
          url,
          filename: `Carta_Frete_${shipment.id}${i > 0 ? `_${i + 1}` : ''}.pdf`,
          label: 'Carta Frete',
          documentType: 'Carta Frete'
        });
      });
    }

    // 5. Comprovante de Agendamento (se existir)
    const agendamentoUrls = findUrlsByKeys(['agendamento', 'comprovante de agendamento', 'troca de nf-e']);
    if (agendamentoUrls.length > 0) {
      agendamentoUrls.forEach((url, i) => {
        attachments.push({
          url,
          filename: `Comprovante_Agendamento_${shipment.id}${i > 0 ? `_${i + 1}` : ''}.pdf`,
          label: 'Comprovante de Agendamento',
          documentType: 'Comprovante de Agendamento'
        });
      });
    }
  } else if (trigger === 'advance_paid') {
    // Comprovante de Pagamento de Adiantamento (combina helper oficial + chaves exatas + campos diretos + fallback)
    const exactAdvUrls = findUrlsByKeys([
      'comprovante de adiantamento',
      'comprovante_adiantamento',
      'comprovante_de_adiantamento',
      'comprovante adiantamento',
      'comprovante de pagamento de adiantamento',
      'comprovanteadiantamento',
      'recibo_adiantamento'
    ]);
    const officialAdvUrl = getShipmentAdvanceProofUrl({ ...shipment, documents: docs });
    const directAdvUrls = [
      ...extractDocUrls((shipment as any).advancePaymentReceiptUrl),
      ...extractDocUrls((shipment as any).advanceProofUrl),
      ...extractDocUrls((shipment as any).comprovanteAdiantamentoUrl),
      ...(officialAdvUrl ? [officialAdvUrl] : []),
    ];
    const fallbackAdvUrls = exactAdvUrls.length === 0 && directAdvUrls.length === 0
      ? findUrlsByKeys(['adiant'])
      : [];
    const advUrls = Array.from(new Set([...exactAdvUrls, ...directAdvUrls, ...fallbackAdvUrls]));

    if (advUrls.length > 0) {
      advUrls.forEach((url, i) => {
        const ext = detectAttachmentExtension(url);
        attachments.push({
          url,
          filename: `Comprovante_Adiantamento_${shipment.id}${i > 0 ? `_${i + 1}` : ''}.${ext}`,
          label: 'Comprovante de Adiantamento',
          documentType: 'Comprovante de Adiantamento'
        });
      });
    }
  } else if (trigger === 'balance_paid') {
    // Comprovante de Pagamento de Saldo (combina helper oficial + chaves exatas + campos diretos + fallback)
    const exactBalanceUrls = findUrlsByKeys([
      'comprovante de pagamento de saldo',
      'comprovante de saldo',
      'comprovante_pagamento_saldo',
      'comprovante_de_saldo',
      'comprovante_saldo',
      'comprovantesaldo',
      'recibo_saldo',
      'quitacao'
    ]);
    const officialBalanceUrl = getShipmentBalanceProofUrl({ ...shipment, documents: docs });
    const directBalanceUrls = [
      ...extractDocUrls((shipment as any).balancePaymentReceiptUrl),
      ...extractDocUrls((shipment as any).balanceProofUrl),
      ...extractDocUrls((shipment as any).comprovanteSaldoUrl),
      ...extractDocUrls((shipment as any).comprovantePagamentoSaldoUrl),
      ...(officialBalanceUrl ? [officialBalanceUrl] : []),
    ];
    const fallbackBalanceUrls = exactBalanceUrls.length === 0 && directBalanceUrls.length === 0
      ? findUrlsByKeys(['saldo', 'quitac'])
      : [];
    const balanceUrls = Array.from(new Set([...exactBalanceUrls, ...directBalanceUrls, ...fallbackBalanceUrls]));

    if (balanceUrls.length > 0) {
      balanceUrls.forEach((url, i) => {
        const ext = detectAttachmentExtension(url);
        attachments.push({
          url,
          filename: `Comprovante_Saldo_${shipment.id}${i > 0 ? `_${i + 1}` : ''}.${ext}`,
          label: 'Comprovante de Pagamento de Saldo',
          documentType: 'Comprovante de Pagamento de Saldo'
        });
      });
    }
  }

  return attachments;
}

/**
 * Constrói o dicionário de variáveis e substitui no template
 */
export function buildInterpolatedMessage(
  templateText: string, 
  context: ShipmentAutomationContext,
  hasAgendamentoDoc: boolean
): string {
  const { shipment, cargo, client, driver } = context;

  const nomeMotorista = extractFirstName(shipment.driverName || driver?.name);
  const origem = cargo?.origin || 'Origem';
  const destino = cargo?.destination || 'Destino';
  const nomeEmbarcador = client?.nomeFantasia || client?.razaoSocial || 'Transcunha Logística';
  const enderecoCarregamento = cargo?.originLocation || client?.address || cargo?.origin || 'Pátio de Carregamento';
  const contatoEmbarcador = client?.phone || cargo?.originLocation || '(35) 9872-1970';
  const dataHorarioCarregamento = formatLoadingWindow(shipment.scheduledDate, shipment.scheduledTime);
  const localDescarga = cargo?.destinationLocation || cargo?.destination || 'Local de Descarga';
  const destinatario = cargo?.destinationLocation 
    ? cargo.destinationLocation.split('-')[0].trim() 
    : (client?.nomeFantasia || 'Destinatário Final');
  const statusAtual = context.targetStatus || shipment.status || 'Em andamento';

  let rendered = templateText;

  // Processa blocos condicionais {{#if agendamento}}...{{/if}}
  const includeAgendamento = hasAgendamentoDoc || (cargo?.requiresScheduling ?? false);
  if (includeAgendamento) {
    rendered = rendered.replace(/\{\{#if agendamento\}\}([\s\S]*?)\{\{\/if\}\}/gi, '$1');
  } else {
    rendered = rendered.replace(/\{\{#if agendamento\}\}([\s\S]*?)\{\{\/if\}\}/gi, '');
  }

  // Mapa de substituição das tags
  const tags: Record<string, string> = {
    nome_motorista: nomeMotorista,
    motorista_nome: nomeMotorista,
    origem: origem,
    destino: destino,
    nome_embarcador: nomeEmbarcador,
    embarcador_nome: nomeEmbarcador,
    endereco_carregamento: enderecoCarregamento,
    local_coleta: enderecoCarregamento,
    contato_embarcador: contatoEmbarcador,
    contato_coleta: contatoEmbarcador,
    data_horario_carregamento: dataHorarioCarregamento,
    data_coleta: dataHorarioCarregamento,
    local_descarga: localDescarga,
    destinatario: destinatario,
    status_atual: statusAtual,
    numero_carga: shipment.id,
    cte_numero: shipment.cteNumber || '',
    placa_veiculo: shipment.horsePlate || 'Não informada',
    valor_frete: shipment.driverFreightValue ? shipment.driverFreightValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '0,00',
    valor_adiantamento: (() => {
      const adv = Number(shipment.advanceValue ?? (shipment.documents as any)?.advance_value ?? 0);
      return Number.isFinite(adv) && adv > 0 ? adv.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '0,00';
    })(),
    valor_saldo: shipment.netBalanceValue ? shipment.netBalanceValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '0,00',
    link_app: TRANSCUNHA_APP_DOWNLOAD_URL
  };

  const interpolated = rendered.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    return tags[key] !== undefined ? tags[key] : match;
  });

  // Garante remoção de "Contato no local" e de qualquer pedido para contatar o local
  const sanitized = sanitizeWhatsAppLocalContact(interpolated);

  return appendTranscunhaAppFooter(sanitized);
}

/**
 * Avalia se um embarque/carga corresponde aos filtros de locais (filial, cliente, origem e destino) da regra
 */
export function matchesAutomationRuleScope(
  rule: WhatsAppAutomationRule,
  context: ShipmentAutomationContext
): boolean {
  const { shipment, cargo, client } = context;

  // 1. Filtro por Filial (vazio = todas)
  if (rule.scope_branch_ids && rule.scope_branch_ids.length > 0) {
    const branchCandidates = [
      cargo?.branchId,
      cargo?.billingBranchKey,
      (shipment as any)?.branchId
    ]
      .filter(Boolean)
      .map(v => String(v).toLowerCase());

    const branchMatch = rule.scope_branch_ids.some(allowed =>
      branchCandidates.includes(String(allowed).toLowerCase())
    );
    if (!branchMatch) return false;
  }

  // 2. Filtro por Cliente / Embarcador (vazio = todos)
  if (rule.scope_client_ids && rule.scope_client_ids.length > 0) {
    const clientCandidates = [cargo?.clientId, client?.id].filter(Boolean).map(String);
    const clientMatch = rule.scope_client_ids.some(id => clientCandidates.includes(String(id)));
    if (!clientMatch) return false;
  }

  // 3. Filtro por Local / Cidade de Origem (vazio = todas)
  if (rule.scope_origins && rule.scope_origins.length > 0) {
    const originHaystack = `${cargo?.origin || ''} ${cargo?.originLocation || ''}`.toLowerCase();
    const originMatch = rule.scope_origins.some(loc =>
      originHaystack.includes(loc.trim().toLowerCase())
    );
    if (!originMatch) return false;
  }

  // 4. Filtro por Local / Cidade de Destino (vazio = todos)
  if (rule.scope_destinations && rule.scope_destinations.length > 0) {
    const destHaystack = `${cargo?.destination || ''} ${cargo?.destinationLocation || ''}`.toLowerCase();
    const destMatch = rule.scope_destinations.some(loc =>
      destHaystack.includes(loc.trim().toLowerCase())
    );
    if (!destMatch) return false;
  }

  return true;
}

/**
 * Função principal para disparar automaticamente as mensagens e anexos do WhatsApp
 * respeitando as regras de locais (filiais, clientes, origens e destinos) e o WhatsApp conectado.
 */
export async function dispatchShipmentWhatsAppTrigger(
  trigger: ShipmentWhatsAppTriggerType, 
  context: ShipmentAutomationContext
): Promise<{
  success: boolean;
  skipped?: boolean;
  phone?: string;
  message?: string;
  dispatchedItems: number;
  sentAttachmentsCount?: number;
  failedAttachments?: string[];
  error?: string;
}> {
  try {
    const { shipment, driver, drivers } = context;

    const triggerDef = SHIPMENT_TRIGGER_TEMPLATES[trigger];
    if (!triggerDef) {
      return { success: false, dispatchedItems: 0, error: `Gatilho "${trigger}" não reconhecido.` };
    }

    // 0. Garante que as configurações compartilhadas do servidor WhatsApp estejam carregadas na nuvem
    await hydrateGatewayConfigFromCloud();

    // 1. Consulta regras de locais/etapas configuradas pelo usuário
    let matchedRule: WhatsAppAutomationRule | undefined;
    try {
      const allRules = await getWhatsAppAutomationRules();
      const triggerRules = allRules.filter(r => r.trigger_event === triggerDef.triggerEvent);
      if (triggerRules.length > 0) {
        matchedRule = triggerRules.find(r => r.is_active && matchesAutomationRuleScope(r, context));
        if (!matchedRule) {
          return {
            success: false,
            skipped: true,
            dispatchedItems: 0,
            message: `Disparo automático "${triggerDef.name}" não aplicado para os locais/filtros configurados.`
          };
        }
      }
    } catch (ruleErr) {
      console.warn('[WhatsApp Automation] Erro ao consultar regras de locais, seguindo com padrão:', ruleErr);
    }

    // 2. Busca número válido do motorista
    const resolved = resolveDriverWhatsApp(shipment, driver, drivers);
    if (!resolved) {
      console.warn(`[WhatsApp Automation] Motorista sem telefone válido cadastrado para o embarque ${shipment.id} (${shipment.driverName})`);
      return {
        success: false,
        dispatchedItems: 0,
        error: `Motorista "${shipment.driverName}" sem número de WhatsApp válido cadastrado.`
      };
    }

    const { cleanPhone, driverName } = resolved;
    const activeInstance = await getWhatsAppInstance();
    const targetInstanceKey = matchedRule?.instance_key || activeInstance?.instance_key;

    // 3. Busca template selecionado na regra ou template customizado do gatilho
    let templateText = triggerDef.bodyText;
    let templateId: string | undefined = matchedRule?.template_id;

    try {
      const activeTemplates = await getWhatsAppTemplates();
      const customMatch =
        (matchedRule?.template_id
          ? activeTemplates.find(t => t.id === matchedRule!.template_id)
          : undefined) ||
        activeTemplates.find(t => t.trigger_event === triggerDef.triggerEvent && t.is_active);

      if (customMatch && customMatch.body_text && customMatch.body_text.trim()) {
        templateText = customMatch.body_text;
        templateId = customMatch.id;
      }
    } catch {
      // Usa template padrão do código
    }

    // 4. Resolve anexos pertinentes para esse gatilho
    // Para gatilhos de comprovante (Adiantamento e Saldo), o anexo é sempre habilitado quando existir arquivo anexado
    const allowAttachments =
      trigger === 'advance_paid' || trigger === 'balance_paid'
        ? true
        : (matchedRule ? matchedRule.send_attachments !== false : true);
    const attachments = allowAttachments ? resolveTriggerAttachments(trigger, context) : [];
    const hasAgendamento = attachments.some(a => a.documentType.toLowerCase().includes('agendamento'));

    // 5. Renderiza corpo da mensagem
    const renderedBody = buildInterpolatedMessage(templateText, context, hasAgendamento);

    let dispatchedCount = 0;
    const delayMs = Math.max(1000, (matchedRule?.delay_seconds ?? 2) * 1000);
    const idempotencySuffix = context.isManualResend ? `:manual:${Date.now()}` : '';

    // 6. Envia texto principal (real, sem simulação)
    const textResult = await enqueueAndDispatchMessage({
      phone: cleanPhone,
      recipientName: driverName,
      renderedBody: renderedBody,
      templateId: templateId,
      driverId: shipment.driverCpf || shipment.driverName,
      shipmentId: shipment.id,
      ruleId: matchedRule?.id,
      instanceKey: targetInstanceKey,
      idempotencyKey: `${matchedRule?.id || trigger}:${shipment.id}:${cleanPhone}:text${idempotencySuffix}`,
      mediaType: 'text',
      metadata: {
        trigger,
        triggerEvent: triggerDef.triggerEvent,
        ruleName: matchedRule?.name,
        shipmentId: shipment.id,
        driverName: driverName,
        attachmentCount: attachments.length
      }
    });

    if (textResult.status === 'failed') {
      return {
        success: false,
        phone: cleanPhone,
        dispatchedItems: 0,
        error: textResult.error_message || 'Falha ao enviar mensagem pelo WhatsApp conectado. Verifique a conexão na aba Mensageiro.'
      };
    }
    dispatchedCount++;

    // 7. Se houver anexos (CT-e, MDF-e, NF-e, Comprovantes de Adiantamento/Saldo), envia individualmente
    let sentAttachmentsCount = 0;
    const failedAttachments: string[] = [];
    if (attachments.length > 0) {
      for (let i = 0; i < attachments.length; i++) {
        const att = attachments[i];
        await new Promise(r => setTimeout(r, delayMs));

        try {
          const isImgAtt = /\.(png|jpe?g|webp|gif)$/i.test(att.filename) || att.url.startsWith('data:image');
          const attCaption = `📎 ${att.label} · Embarque #${shipment.id}`;
          const attUrlTail = att.url.slice(-24).replace(/[^a-zA-Z0-9]/g, '');
          const attRes = await enqueueAndDispatchMessage({
            phone: cleanPhone,
            recipientName: driverName,
            renderedBody: attCaption,
            driverId: shipment.driverCpf || shipment.driverName,
            shipmentId: shipment.id,
            ruleId: matchedRule?.id,
            instanceKey: targetInstanceKey,
            idempotencyKey: `${matchedRule?.id || trigger}:${shipment.id}:${cleanPhone}:att:${i}:${attUrlTail}${idempotencySuffix}`,
            mediaType: isImgAtt ? 'image' : 'document',
            mediaUrl: att.url,
            mediaFilename: att.filename,
            metadata: {
              trigger,
              triggerEvent: triggerDef.triggerEvent,
              documentType: att.documentType,
              shipmentId: shipment.id,
              driverName: driverName
            }
          });
          if (attRes.status !== 'failed') {
            dispatchedCount++;
            sentAttachmentsCount++;
          } else {
            failedAttachments.push(`${att.label} (${attRes.error_message || 'erro no gateway'})`);
            console.warn(`[WhatsApp Automation] Falha no gateway ao enviar anexo ${att.filename}:`, attRes.error_message);
          }
        } catch (attErr: any) {
          failedAttachments.push(`${att.label} (${attErr?.message || 'erro inesperado'})`);
          console.warn(`[WhatsApp Automation] Falha ao enviar anexo ${att.filename}:`, attErr);
        }
      }
    }

    const attachmentSummary =
      sentAttachmentsCount > 0
        ? ` + ${sentAttachmentsCount} anexo${sentAttachmentsCount > 1 ? 's' : ''}`
        : failedAttachments.length > 0
        ? ` (aviso: falha ao enviar anexo ${failedAttachments.join(', ')})`
        : '';

    return {
      success: true,
      phone: cleanPhone,
      dispatchedItems: dispatchedCount,
      sentAttachmentsCount,
      failedAttachments,
      message: `WhatsApp enviado com sucesso para ${driverName} (mensagem${attachmentSummary}).`
    };
  } catch (err: any) {
    console.error(`[WhatsApp Automation] Erro no gatilho ${trigger}:`, err);
    return {
      success: false,
      dispatchedItems: 0,
      error: err?.message || 'Erro inesperado no envio automático do WhatsApp.'
    };
  }
}

/**
 * Orquestrador unificado para disparar automaticamente todos os gatilhos de WhatsApp
 * aplicáveis a uma transição de status (`previousStatus` -> `targetStatus`), em sequência ordenada.
 */
export async function dispatchShipmentStatusTransitionWhatsApp(
  context: ShipmentAutomationContext & { targetStatus: ShipmentStatus }
): Promise<{
  triggers: ShipmentWhatsAppTriggerType[];
  succeeded: ShipmentWhatsAppTriggerType[];
  skipped: ShipmentWhatsAppTriggerType[];
  errors: string[];
  attachmentWarnings: string[];
  totalDispatched: number;
  totalAttachmentsSent: number;
}> {
  const triggers = resolveTriggersForStatusTransition(context.previousStatus, context.targetStatus);
  const succeeded: ShipmentWhatsAppTriggerType[] = [];
  const skipped: ShipmentWhatsAppTriggerType[] = [];
  const errors: string[] = [];
  const attachmentWarnings: string[] = [];
  let totalDispatched = 0;
  let totalAttachmentsSent = 0;

  for (let idx = 0; idx < triggers.length; idx++) {
    const trig = triggers[idx];
    if (idx > 0) {
      await new Promise(r => setTimeout(r, 1500));
    }
    const res = await dispatchShipmentWhatsAppTrigger(trig, context);
    if (res.success) {
      succeeded.push(trig);
      totalDispatched += res.dispatchedItems;
      totalAttachmentsSent += res.sentAttachmentsCount || 0;
      if (res.failedAttachments && res.failedAttachments.length > 0) {
        attachmentWarnings.push(...res.failedAttachments);
      }
    } else if (res.skipped) {
      skipped.push(trig);
    } else if (res.error) {
      errors.push(res.error);
    }
  }

  return { triggers, succeeded, skipped, errors, attachmentWarnings, totalDispatched, totalAttachmentsSent };
}
