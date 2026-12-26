import {
  Shipment,
  Cargo,
  Client,
  Product,
  Vehicle,
  User,
  ShipmentStatus,
  CorporateEmailAttachment,
} from '../types';
import { corporateEmailService } from './corporateEmailService';
import {
  getShipmentCteFileUrl,
  getShipmentTmsOrderUrl,
  isDocumentMetadataKey,
  normalizeDocumentUrl,
} from '../utils/documentViewer';
import { generateLoadingOrderPDF } from '../utils/pdfGenerator';

export type ShipmentAutoEmailTrigger = 'loading_order_release' | 'fiscal_docs_release';

export interface ShipmentEmailAutomationContext {
  shipment: Shipment;
  cargo?: Cargo | null;
  client?: Client | null;
  clients?: Client[];
  products?: Product[];
  vehicles?: Vehicle[];
  user?: User | null;
  previousStatus?: ShipmentStatus;
  targetStatus: ShipmentStatus;
  newUploadedDocuments?: Record<string, string[]>;
}

export interface ShipmentEmailDispatchResult {
  triggered: boolean;
  trigger?: ShipmentAutoEmailTrigger;
  label?: string;
  recipientsCount?: number;
  attachmentsCount?: number;
  messageId?: string;
  error?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Proteção anti-duplicidade em memória (evita reenvio acidental em menos de 60s para o mesmo embarque/gatilho)
const recentAutoEmailDispatches = new Map<string, number>();
const DEDUP_WINDOW_MS = 60_000;

export function isValidEmailAddress(email: string): boolean {
  return EMAIL_REGEX.test(String(email || '').trim());
}

export function normalizeEmailList(rawEmails?: string[] | null): string[] {
  if (!Array.isArray(rawEmails)) return [];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of rawEmails) {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean && isValidEmailAddress(clean) && !seen.has(clean)) {
      seen.add(clean);
      valid.push(clean);
    }
  }
  return valid;
}

export function resolveAutoEmailTriggerForTransition(
  previousStatus: ShipmentStatus | undefined,
  targetStatus: ShipmentStatus
): ShipmentAutoEmailTrigger | null {
  if (!previousStatus || !targetStatus || previousStatus === targetStatus) return null;
  if (targetStatus === ShipmentStatus.Cancelado) return null;

  // Regra 1: Ag. Seguradora -> Ag. Carregamento (Ordem de Carregamento)
  if (
    previousStatus === ShipmentStatus.AguardandoSeguradora &&
    targetStatus === ShipmentStatus.AguardandoCarregamento
  ) {
    return 'loading_order_release';
  }

  // Regra 2: Ag. Fiscal -> Ag. Adiantamento (CT-e, MDF-e e Nota Fiscal)
  if (
    previousStatus === ShipmentStatus.AguardandoFiscal &&
    targetStatus === ShipmentStatus.AguardandoAdiantamento
  ) {
    return 'fiscal_docs_release';
  }

  return null;
}

function extractUrlsFromDocValue(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) {
    const out: string[] = [];
    for (const item of val) {
      const normalized = normalizeDocumentUrl(item);
      if (normalized) out.push(normalized);
    }
    return out;
  }
  const normalized = normalizeDocumentUrl(val);
  return normalized ? [normalized] : [];
}

function inferExtensionAndMime(url: string): { ext: string; mime: string } {
  const lower = String(url || '').toLowerCase();
  if (lower.startsWith('data:application/pdf')) return { ext: 'pdf', mime: 'application/pdf' };
  if (lower.startsWith('data:text/xml') || lower.startsWith('data:application/xml')) {
    return { ext: 'xml', mime: 'application/xml' };
  }
  if (lower.startsWith('data:image/png')) return { ext: 'png', mime: 'image/png' };
  if (lower.startsWith('data:image/jpeg') || lower.startsWith('data:image/jpg')) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (lower.startsWith('data:image/webp')) return { ext: 'webp', mime: 'image/webp' };

  const cleanPath = lower.split('?')[0].split('#')[0];
  if (cleanPath.endsWith('.xml')) return { ext: 'xml', mime: 'application/xml' };
  if (cleanPath.endsWith('.png')) return { ext: 'png', mime: 'image/png' };
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (cleanPath.endsWith('.webp')) return { ext: 'webp', mime: 'image/webp' };
  return { ext: 'pdf', mime: 'application/pdf' };
}

async function urlToEmailAttachment(
  url: string,
  filenameBase: string,
  index: number
): Promise<CorporateEmailAttachment | null> {
  const { ext, mime } = inferExtensionAndMime(url);
  const safeBase = filenameBase.replace(/[^a-zA-Z0-9_\-]/g, '_');
  const filename = `${safeBase}${index > 0 ? `_${index + 1}` : ''}.${ext}`;

  if (url.startsWith('http://') || url.startsWith('https://')) {
    return {
      id: `auto_att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      filename,
      sizeBytes: 0,
      contentType: mime,
      url,
    };
  }

  if (url.startsWith('data:')) {
    const rawB64 = url.split(',')[1] || '';
    return {
      id: `auto_att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      filename,
      sizeBytes: Math.round((rawB64.length * 3) / 4),
      contentType: mime,
      base64: url,
    };
  }

  if (url.startsWith('blob:')) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return {
        id: `auto_att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        filename,
        sizeBytes: blob.size,
        contentType: blob.type || mime,
        base64: dataUrl,
      };
    } catch {
      return null;
    }
  }

  return null;
}

function collectUrlsMatchingKeys(
  docs: Record<string, any>,
  matchFn: (normalizedKey: string) => boolean
): string[] {
  const urls: string[] = [];
  for (const [key, val] of Object.entries(docs)) {
    if (isDocumentMetadataKey(key)) continue;
    const normKey = key
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
    if (matchFn(normKey)) {
      urls.push(...extractUrlsFromDocValue(val));
    }
  }
  return Array.from(new Set(urls));
}

async function resolveLoadingOrderAttachments(
  context: ShipmentEmailAutomationContext
): Promise<{ attachments: CorporateEmailAttachment[]; labels: string[] }> {
  const { shipment, cargo, clients = [], products = [], vehicles = [], newUploadedDocuments } = context;
  const mergedDocs = { ...(shipment.documents || {}), ...(newUploadedDocuments || {}) };

  const ocUrls = new Set<string>();
  const directOc = getShipmentTmsOrderUrl({ ...shipment, documents: mergedDocs });
  if (directOc) ocUrls.add(directOc);

  const matchedOc = collectUrlsMatchingKeys(
    mergedDocs,
    (k) =>
      (k.includes('ordem') && (k.includes('carregamento') || k.includes('tms') || k.includes('oc'))) ||
      k === 'oc' ||
      k === 'oc tms' ||
      k === 'oc_tms'
  );
  matchedOc.forEach((u) => ocUrls.add(u));

  const attachments: CorporateEmailAttachment[] = [];
  const labels: string[] = [];

  let idx = 0;
  for (const url of ocUrls) {
    const att = await urlToEmailAttachment(url, `Ordem_Carregamento_${shipment.id}`, idx++);
    if (att) {
      attachments.push(att);
      labels.push('Ordem de Carregamento (Anexo do Embarque)');
    }
  }

  // Se ainda não houver arquivo físico de OC anexado no embarque, gera automaticamente o PDF oficial da OC Transcunha
  if (attachments.length === 0 && cargo) {
    try {
      const generated = generateLoadingOrderPDF(
        shipment,
        cargo,
        clients,
        products,
        vehicles,
        undefined,
        undefined,
        { returnBase64Only: true }
      );
      if (generated && generated.base64) {
        attachments.push({
          id: `auto_oc_pdf_${Date.now()}`,
          filename: generated.filename || `OC_${shipment.id}.pdf`,
          sizeBytes: generated.sizeBytes || 0,
          contentType: 'application/pdf',
          base64: generated.base64,
        });
        labels.push('Ordem de Carregamento (PDF Oficial Transcunha)');
      }
    } catch (pdfErr) {
      console.warn('[ShipmentEmailAutomation] Falha ao gerar PDF automático da Ordem de Carregamento:', pdfErr);
    }
  }

  return { attachments, labels };
}

async function resolveFiscalAttachments(
  context: ShipmentEmailAutomationContext
): Promise<{ attachments: CorporateEmailAttachment[]; labels: string[] }> {
  const { shipment, newUploadedDocuments } = context;
  const mergedDocs = { ...(shipment.documents || {}), ...(newUploadedDocuments || {}) };

  const attachments: CorporateEmailAttachment[] = [];
  const labels: string[] = [];
  const seenUrls = new Set<string>();

  const pushGroup = async (urls: string[], baseName: string, label: string) => {
    let idx = 0;
    for (const url of urls) {
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);
      const att = await urlToEmailAttachment(url, baseName, idx++);
      if (att) {
        attachments.push(att);
        if (idx === 1) labels.push(label);
      }
    }
  };

  // 1. CT-e
  const cteUrls = new Set<string>();
  const primaryCte = getShipmentCteFileUrl({ ...shipment, documents: mergedDocs });
  if (primaryCte) cteUrls.add(primaryCte);
  collectUrlsMatchingKeys(
    mergedDocs,
    (k) => k.includes('ct-e') || k.includes('cte') || k.includes('dacte') || k.includes('conhecimento')
  ).forEach((u) => cteUrls.add(u));
  await pushGroup(
    Array.from(cteUrls),
    `CTE_${shipment.cteNumber || shipment.id}`,
    `CT-e${shipment.cteNumber ? ` nº ${shipment.cteNumber}` : ''}`
  );

  // 2. MDF-e
  const mdfeUrls = collectUrlsMatchingKeys(
    mergedDocs,
    (k) => k.includes('mdf-e') || k.includes('mdfe') || k.includes('manifesto')
  );
  await pushGroup(
    mdfeUrls,
    `MDFE_${shipment.mdfeNumber || shipment.id}`,
    `MDF-e${shipment.mdfeNumber ? ` nº ${shipment.mdfeNumber}` : ''}`
  );

  // 3. Nota Fiscal (NF-e / DANFE)
  const nfeUrls = collectUrlsMatchingKeys(
    mergedDocs,
    (k) =>
      k.includes('nota fiscal') ||
      k.includes('nf-e') ||
      k.includes('nfe') ||
      k.includes('danfe') ||
      k === 'nota' ||
      k === 'notas' ||
      k.startsWith('nota ') ||
      k.startsWith('nota_')
  );
  await pushGroup(
    nfeUrls,
    `NFE_${shipment.nfeNumber || shipment.id}`,
    `Nota Fiscal (NF-e)${shipment.nfeNumber ? ` nº ${shipment.nfeNumber}` : ''}`
  );

  return { attachments, labels };
}

function buildAutoEmailBody(params: {
  trigger: ShipmentAutoEmailTrigger;
  shipment: Shipment;
  cargo: Cargo;
  client?: Client | null;
  productName?: string;
  attachmentLabels: string[];
}): { subject: string; bodyHtml: string; bodyText: string } {
  const { trigger, shipment, cargo, client, productName, attachmentLabels } = params;
  const clientName = client?.nomeFantasia || client?.razaoSocial || 'Cliente / Embarcador';
  const plate = (shipment.horsePlate || 'Não informada').toUpperCase();
  const trailers = [shipment.trailer1Plate, shipment.trailer2Plate, shipment.trailer3Plate]
    .filter(Boolean)
    .map((p) => String(p).toUpperCase())
    .join(' / ');
  const routeStr = `${cargo.origin || 'Origem'} → ${cargo.destination || 'Destino'}`;
  const tonnageStr = `${(Number(shipment.loadedTonnage || shipment.shipmentTonnage) || 0).toLocaleString('pt-BR')} ton`;
  const scheduledStr = shipment.scheduledDate
    ? new Date(`${shipment.scheduledDate}T00:00:00`).toLocaleDateString('pt-BR')
    : 'A confirmar';
  const orderNum = cargo.orderNumber || cargo.tmsLoteNumber || '-';

  const isLoading = trigger === 'loading_order_release';
  const badgeText = isLoading
    ? 'LIBERAÇÃO PARA CARREGAMENTO • ORDEM DE CARREGAMENTO'
    : 'DOCUMENTAÇÃO FISCAL EMITIDA • CT-e / MDF-e / NF-e';
  const headingText = isLoading
    ? `Ordem de Carregamento — Embarque #${shipment.id}`
    : `Documentação Fiscal — Embarque #${shipment.id}`;
  const introText = isLoading
    ? `Informamos que o embarque <strong>#${shipment.id}</strong> teve a etapa de seguradora/risco liberada e foi transferido para <strong>Aguardando Carregamento</strong>. Segue em anexo a <strong>Ordem de Carregamento</strong>.`
    : `Informamos que a emissão fiscal do embarque <strong>#${shipment.id}</strong> foi concluída (transferido para <strong>Aguardando Adiantamento</strong>). Seguem em anexo os documentos fiscais da viagem (<strong>CT-e, MDF-e e Nota Fiscal</strong>).`;

  const subject = isLoading
    ? `[TRANSCUNHA] Ordem de Carregamento — Embarque #${shipment.id} • Placa ${plate} (${cargo.origin} → ${cargo.destination})`
    : `[TRANSCUNHA] Documentação Fiscal (CT-e / MDF-e / NF-e) — Embarque #${shipment.id}${shipment.cteNumber ? ` • CT-e ${shipment.cteNumber}` : ''} • Placa ${plate}`;

  const docsHtml =
    attachmentLabels.length > 0
      ? attachmentLabels
          .map(
            (lbl) =>
              `<li style="margin: 4px 0; color: #0f172a; font-size: 13px;">📎 <strong>${lbl}</strong></li>`
          )
          .join('')
      : `<li style="margin: 4px 0; color: #b45309; font-size: 13px;">Nenhum arquivo PDF anexado no momento da transição.</li>`;

  const fiscalRowsHtml = !isLoading
    ? `
      <tr>
        <td style="padding: 6px 10px; font-weight: 700; color: #64748b; width: 170px; border-bottom: 1px solid #e2e8f0;">CT-e / MDF-e / NF-e:</td>
        <td style="padding: 6px 10px; color: #0f172a; font-family: monospace; font-weight: 700; border-bottom: 1px solid #e2e8f0;">
          CT-e: ${shipment.cteNumber || '-'} &nbsp;|&nbsp; MDF-e: ${shipment.mdfeNumber || '-'} &nbsp;|&nbsp; NF-e: ${shipment.nfeNumber || '-'}
        </td>
      </tr>
    `
    : '';

  const bodyHtml = `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; padding: 20px; color: #334155;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 660px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0;">
    <tr>
      <td style="background: linear-gradient(135deg, #0f172a 0%, #0f5132 100%); padding: 22px 24px; color: #ffffff;">
        <div style="font-size: 10px; font-weight: 800; letter-spacing: 0.8px; color: #86efac; text-transform: uppercase;">${badgeText}</div>
        <h2 style="margin: 6px 0 0 0; font-size: 19px; font-weight: 800;">${headingText}</h2>
      </td>
    </tr>
    <tr>
      <td style="padding: 22px 24px;">
        <p style="font-size: 14px; line-height: 1.6; margin: 0 0 16px 0; color: #1e293b;">
          Prezados(as),
        </p>
        <p style="font-size: 14px; line-height: 1.6; margin: 0 0 18px 0; color: #334155;">
          ${introText}
        </p>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse; border: 1px solid #e2e8f0; border-radius: 8px; margin-bottom: 18px; font-size: 13px;">
          <tr>
            <td style="padding: 6px 10px; font-weight: 700; color: #64748b; width: 170px; border-bottom: 1px solid #e2e8f0;">Cliente / Embarcador:</td>
            <td style="padding: 6px 10px; color: #0f172a; font-weight: 700; border-bottom: 1px solid #e2e8f0;">${clientName}</td>
          </tr>
          <tr>
            <td style="padding: 6px 10px; font-weight: 700; color: #64748b; border-bottom: 1px solid #e2e8f0;">Rota:</td>
            <td style="padding: 6px 10px; color: #0f172a; font-weight: 600; border-bottom: 1px solid #e2e8f0;">${routeStr}</td>
          </tr>
          <tr>
            <td style="padding: 6px 10px; font-weight: 700; color: #64748b; border-bottom: 1px solid #e2e8f0;">Produto / Pedido:</td>
            <td style="padding: 6px 10px; color: #0f172a; border-bottom: 1px solid #e2e8f0;">${productName || cargo.productId || '-'} &nbsp;•&nbsp; Pedido: <strong>${orderNum}</strong></td>
          </tr>
          <tr>
            <td style="padding: 6px 10px; font-weight: 700; color: #64748b; border-bottom: 1px solid #e2e8f0;">Volume / Data:</td>
            <td style="padding: 6px 10px; color: #0f172a; border-bottom: 1px solid #e2e8f0;">${tonnageStr} &nbsp;•&nbsp; Programado: <strong>${scheduledStr}</strong></td>
          </tr>
          <tr>
            <td style="padding: 6px 10px; font-weight: 700; color: #64748b; border-bottom: 1px solid #e2e8f0;">Motorista / CPF:</td>
            <td style="padding: 6px 10px; color: #0f172a; border-bottom: 1px solid #e2e8f0;">${shipment.driverName || '-'} ${shipment.driverCpf ? `(${shipment.driverCpf})` : ''}</td>
          </tr>
          <tr>
            <td style="padding: 6px 10px; font-weight: 700; color: #64748b; border-bottom: 1px solid #e2e8f0;">Veículo / Placas:</td>
            <td style="padding: 6px 10px; color: #0f172a; font-family: monospace; font-weight: 700; border-bottom: 1px solid #e2e8f0;">${plate}${trailers ? ` / ${trailers}` : ''}</td>
          </tr>
          ${fiscalRowsHtml}
        </table>

        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #0f5132; border-radius: 6px; padding: 12px 14px; margin-bottom: 16px;">
          <div style="font-size: 12px; font-weight: 800; color: #0f5132; text-transform: uppercase; margin-bottom: 6px;">Documentos Anexados</div>
          <ul style="margin: 0; padding-left: 16px; list-style: none;">
            ${docsHtml}
          </ul>
        </div>

        <p style="font-size: 12px; color: #64748b; margin: 0;">
          Disparo automático realizado pelo sistema operacional <strong>Transcunha Transportes e Logística</strong>.
        </p>
      </td>
    </tr>
  </table>
</div>
`.trim();

  const bodyText = [
    headingText,
    '',
    isLoading
      ? `Embarque #${shipment.id} liberado de Ag. Seguradora para Ag. Carregamento. Ordem de Carregamento em anexo.`
      : `Embarque #${shipment.id} transferido de Ag. Fiscal para Ag. Adiantamento. Documentação fiscal (CT-e, MDF-e e NF-e) em anexo.`,
    `Cliente: ${clientName}`,
    `Rota: ${routeStr}`,
    `Produto: ${productName || cargo.productId || '-'} | Pedido: ${orderNum}`,
    `Peso: ${tonnageStr} | Data: ${scheduledStr}`,
    `Motorista: ${shipment.driverName || '-'} | Placa: ${plate}${trailers ? ` / ${trailers}` : ''}`,
    !isLoading
      ? `CT-e: ${shipment.cteNumber || '-'} | MDF-e: ${shipment.mdfeNumber || '-'} | NF-e: ${shipment.nfeNumber || '-'}`
      : '',
    `Anexos: ${attachmentLabels.length > 0 ? attachmentLabels.join(', ') : 'Nenhum anexo encontrado'}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, bodyHtml, bodyText };
}

/**
 * Avalia e dispara automaticamente o e-mail configurado na carga ao ocorrer
 * uma das transições de status configuradas:
 * 1) Ag. Seguradora -> Ag. Carregamento (Ordem de Carregamento)
 * 2) Ag. Fiscal -> Ag. Adiantamento (CT-e, MDF-e e Nota Fiscal)
 */
export async function dispatchShipmentStatusTransitionEmail(
  context: ShipmentEmailAutomationContext
): Promise<ShipmentEmailDispatchResult> {
  const { shipment, cargo, client, products = [], user, previousStatus, targetStatus } = context;

  const trigger = resolveAutoEmailTriggerForTransition(previousStatus, targetStatus);
  if (!trigger) {
    return { triggered: false };
  }

  const config = cargo?.autoEmailConfig;
  if (!cargo || !config || !config.enabled) {
    return { triggered: false };
  }

  const rule =
    trigger === 'loading_order_release' ? config.onLoadingRelease : config.onFiscalRelease;
  if (!rule || !rule.enabled) {
    return { triggered: false };
  }

  const recipients = normalizeEmailList(rule.recipients);
  if (recipients.length === 0) {
    return { triggered: false };
  }

  // Anti-duplicidade para o mesmo embarque e gatilho
  const dedupKey = `${shipment.id}::${trigger}`;
  const now = Date.now();
  const lastSent = recentAutoEmailDispatches.get(dedupKey);
  if (lastSent && now - lastSent < DEDUP_WINDOW_MS) {
    return { triggered: false };
  }
  recentAutoEmailDispatches.set(dedupKey, now);

  const label =
    trigger === 'loading_order_release'
      ? 'Ordem de Carregamento (Ag. Seguradora → Ag. Carregamento)'
      : 'CT-e, MDF-e e Nota Fiscal (Ag. Fiscal → Ag. Adiantamento)';

  try {
    const resolvedAttachments =
      trigger === 'loading_order_release'
        ? await resolveLoadingOrderAttachments(context)
        : await resolveFiscalAttachments(context);

    const productName = products.find((p) => p.id === cargo.productId)?.name || cargo.productId;
    const { subject, bodyHtml, bodyText } = buildAutoEmailBody({
      trigger,
      shipment,
      cargo,
      client,
      productName,
      attachmentLabels: resolvedAttachments.labels,
    });

    const savedCreds = await corporateEmailService.ensureCredentialsLoaded();
    const accountEmail = (
      (savedCreds.authEmail && savedCreds.authEmail.trim()) ||
      user?.corporateEmail ||
      'operacional@transcunhaoficial.com.br'
    ).trim();

    const sendRes = await corporateEmailService.sendOutgoingEmail({
      to: recipients,
      subject,
      bodyHtml,
      bodyText,
      accountEmail,
      appPassword: savedCreds.appPassword || undefined,
      attachments: resolvedAttachments.attachments,
    });

    return {
      triggered: true,
      trigger,
      label,
      recipientsCount: recipients.length,
      attachmentsCount: resolvedAttachments.attachments.length,
      messageId: sendRes.messageId,
    };
  } catch (err: any) {
    recentAutoEmailDispatches.delete(dedupKey);
    return {
      triggered: true,
      trigger,
      label,
      recipientsCount: recipients.length,
      error: err?.message || 'Erro ao disparar e-mail automático.',
    };
  }
}
