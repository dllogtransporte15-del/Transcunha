import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Check,
  CheckCheck,
  Clock,
  AlertTriangle,
  RefreshCw,
  Send,
  Phone,
  Truck,
  MapPin,
  Copy,
  ExternalLink,
  Paperclip,
  Trash2,
  Users,
  Sparkles,
  Zap,
  MessageSquare,
  ArrowLeft,
  Loader2,
} from 'lucide-react';
import type { Cargo, Driver, Shipment } from '../../types';
import type { WhatsAppQueueItem, WhatsAppQueueStatus } from '../../types/whatsapp';
import {
  arePhoneNumbersEqual,
  deleteQueueItem,
  enqueueAndDispatchMessage,
  formatDisplayPhone,
  processQueueItemImmediately,
  retryFailedQueueItem,
  sanitizePhoneNumber,
} from '../../services/whatsappService';
import { useToast } from '../../hooks/useToast';

interface WhatsAppDriverHistoryPanelProps {
  queue: WhatsAppQueueItem[];
  drivers?: Driver[];
  shipments?: Shipment[];
  cargos?: Cargo[];
  isConnected?: boolean;
  connectedPhoneDisplay?: string;
  onReload: () => Promise<void> | void;
}

type HistoryFilterKey = 'all' | 'sent' | 'failed' | 'broadcast' | 'automation' | 'today';

interface DriverThread {
  threadKey: string;
  driver?: Driver;
  displayName: string;
  phone: string;
  phoneDisplay: string;
  isRegisteredDriver: boolean;
  messages: WhatsAppQueueItem[]; // ordenadas da mais antiga para a mais recente
  lastMessage: WhatsAppQueueItem;
  lastTimestampMs: number;
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  hasBroadcast: boolean;
  hasAutomation: boolean;
  hasToday: boolean;
}

const getInitials = (name?: string): string => {
  if (!name) return 'MT';
  const cleaned = name.replace(/[^A-Za-zÀ-ÿ\s]/g, '').trim();
  if (!cleaned) return 'WA';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const getItemTimestampMs = (item: WhatsAppQueueItem): number => {
  const raw = item.sent_at || item.created_at || item.scheduled_for;
  const ms = raw ? new Date(raw).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
};

const formatDateGroupLabel = (ms: number): string => {
  if (!ms) return 'Sem data';
  const dt = new Date(ms);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86400000;
  if (ms >= todayStart) return 'Hoje';
  if (ms >= yesterdayStart) return 'Ontem';
  return dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const formatListTimestamp = (ms: number): string => {
  if (!ms) return '';
  const dt = new Date(ms);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86400000;
  if (ms >= todayStart) {
    return dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  if (ms >= yesterdayStart) return 'Ontem';
  return dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};

const isSentSuccess = (status: WhatsAppQueueStatus): boolean =>
  status === 'sent' || status === 'delivered' || status === 'read';

const normalizePhoneTail = (phone?: string): string => {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  const no55 = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  return no55.length >= 8 ? no55.slice(-8) : no55;
};

const isBroadcastItem = (item: WhatsAppQueueItem): boolean =>
  item.metadata?.source === 'recommended_drivers_smart_dispatcher' ||
  Boolean(item.idempotency_key?.startsWith('cargo_broadcast_'));

const isAutomationItem = (item: WhatsAppQueueItem): boolean =>
  Boolean(item.rule_id || item.shipment_id || item.metadata?.triggerEvent || item.metadata?.statusTransition);

const getOriginTagInfo = (
  item: WhatsAppQueueItem,
  shipmentMap: Map<string, Shipment>,
  cargoMap: Map<string, Cargo>
): { label: string; kind: 'broadcast' | 'automation' | 'manual' } => {
  if (isBroadcastItem(item)) {
    const seq = item.metadata?.cargoSequenceId;
    const orig = item.metadata?.origin;
    const dest = item.metadata?.destination;
    const route = orig && dest ? ` · ${orig} → ${dest}` : '';
    return {
      label: `Divulgação de Carga${seq ? ` #${seq}` : ''}${route}`,
      kind: 'broadcast',
    };
  }

  if (isAutomationItem(item)) {
    const triggerLabel =
      item.metadata?.triggerLabel ||
      item.metadata?.ruleName ||
      item.metadata?.statusTransition ||
      '';
    const ship = item.shipment_id ? shipmentMap.get(item.shipment_id) : undefined;
    const cargo = ship ? cargoMap.get(ship.cargoId) : undefined;
    const refPart = ship ? ` · Embarque ${ship.id}` : item.shipment_id ? ` · ${item.shipment_id}` : '';
    const routePart = cargo ? ` (${cargo.origin} → ${cargo.destination})` : '';
    return {
      label: `Automático${triggerLabel ? `: ${triggerLabel}` : ''}${refPart}${routePart}`,
      kind: 'automation',
    };
  }

  return { label: 'Disparo Manual', kind: 'manual' };
};

export const WhatsAppDriverHistoryPanel: React.FC<WhatsAppDriverHistoryPanelProps> = ({
  queue,
  drivers = [],
  shipments = [],
  cargos = [],
  isConnected = true,
  connectedPhoneDisplay,
  onReload,
}) => {
  const { showToast } = useToast();
  const [searchTerm, setSearchTerm] = useState('');
  const [activeFilter, setActiveFilter] = useState<HistoryFilterKey>('all');
  const [selectedThreadKey, setSelectedThreadKey] = useState<string | null>(null);
  const [mobileShowChat, setMobileShowChat] = useState(false);

  // Ações por mensagem e envio rápido dentro da janela do motorista
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [quickMessage, setQuickMessage] = useState('');
  const [isSendingQuick, setIsSendingQuick] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const shipmentMap = useMemo(() => new Map(shipments.map(s => [s.id, s])), [shipments]);
  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);

  // Índices de motoristas para cruzamento O(1)
  const driverIndex = useMemo(() => {
    const byId = new Map<string, Driver>();
    const byPhoneTail = new Map<string, Driver>();
    const byName = new Map<string, Driver>();
    for (const d of drivers) {
      byId.set(d.id, d);
      const tail = normalizePhoneTail(d.phone);
      if (tail && !byPhoneTail.has(tail)) byPhoneTail.set(tail, d);
      const secTail = normalizePhoneTail(d.secondaryPhone);
      if (secTail && !byPhoneTail.has(secTail)) byPhoneTail.set(secTail, d);
      const nameKey = (d.name || '').trim().toUpperCase();
      if (nameKey && !byName.has(nameKey)) byName.set(nameKey, d);
    }
    return { byId, byPhoneTail, byName };
  }, [drivers]);

  // Agrupa mensagens em 1 janela por motorista
  const threads: DriverThread[] = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const groups = new Map<
      string,
      {
        driver?: Driver;
        fallbackName?: string;
        phone: string;
        items: WhatsAppQueueItem[];
      }
    >();

    for (const item of queue) {
      const rawPhone = item.recipient_phone || item.phone_number || '';
      const cleanPhone = sanitizePhoneNumber(rawPhone);
      const tail = normalizePhoneTail(rawPhone);

      // Tenta resolver o motorista cadastrado
      let matchedDriver: Driver | undefined = item.driver_id
        ? driverIndex.byId.get(item.driver_id)
        : undefined;

      if (!matchedDriver && tail) {
        const cand = driverIndex.byPhoneTail.get(tail);
        if (cand && (arePhoneNumbersEqual(cand.phone, rawPhone) || arePhoneNumbersEqual(cand.secondaryPhone, rawPhone))) {
          matchedDriver = cand;
        }
      }

      if (!matchedDriver && item.shipment_id) {
        const ship = shipmentMap.get(item.shipment_id);
        if (ship?.driverName) {
          matchedDriver = driverIndex.byName.get(ship.driverName.trim().toUpperCase());
        }
      }

      if (!matchedDriver && item.recipient_name) {
        matchedDriver = driverIndex.byName.get(item.recipient_name.trim().toUpperCase());
      }

      const threadKey = matchedDriver
        ? `drv:${matchedDriver.id}`
        : tail
        ? `tel:${tail}`
        : `name:${(item.recipient_name || item.id).toLowerCase()}`;

      const existing = groups.get(threadKey);
      const bestName =
        matchedDriver?.name ||
        item.recipient_name ||
        item.metadata?.driverName ||
        (cleanPhone ? formatDisplayPhone(cleanPhone) : 'Destinatário');

      if (!existing) {
        groups.set(threadKey, {
          driver: matchedDriver,
          fallbackName: bestName,
          phone: cleanPhone || rawPhone,
          items: [item],
        });
      } else {
        existing.items.push(item);
        if (!existing.driver && matchedDriver) existing.driver = matchedDriver;
        if ((!existing.fallbackName || existing.fallbackName.startsWith('+')) && item.recipient_name) {
          existing.fallbackName = item.recipient_name;
        }
        if (!existing.phone && (cleanPhone || rawPhone)) {
          existing.phone = cleanPhone || rawPhone;
        }
      }
    }

    const result: DriverThread[] = [];
    for (const [threadKey, g] of groups.entries()) {
      // Ordena mensagens da mais antiga para a mais recente dentro da janela
      const sortedMsgs = [...g.items].sort((a, b) => getItemTimestampMs(a) - getItemTimestampMs(b));
      const lastMessage = sortedMsgs[sortedMsgs.length - 1];
      const lastTimestampMs = getItemTimestampMs(lastMessage);
      const phone = g.phone || sanitizePhoneNumber(g.driver?.phone || '');
      const phoneDisplay = phone ? formatDisplayPhone(phone) : g.driver?.phone || 'Sem telefone';

      result.push({
        threadKey,
        driver: g.driver,
        displayName: g.driver?.name || g.fallbackName || phoneDisplay,
        phone,
        phoneDisplay,
        isRegisteredDriver: Boolean(g.driver),
        messages: sortedMsgs,
        lastMessage,
        lastTimestampMs,
        sentCount: sortedMsgs.filter(m => isSentSuccess(m.status)).length,
        failedCount: sortedMsgs.filter(m => m.status === 'failed').length,
        pendingCount: sortedMsgs.filter(m => m.status === 'pending' || m.status === 'processing').length,
        hasBroadcast: sortedMsgs.some(isBroadcastItem),
        hasAutomation: sortedMsgs.some(isAutomationItem),
        hasToday: sortedMsgs.some(m => getItemTimestampMs(m) >= todayStart),
      });
    }

    // Ordena motoristas pelo último disparo mais recente no topo
    result.sort((a, b) => b.lastTimestampMs - a.lastTimestampMs);
    return result;
  }, [queue, driverIndex, shipmentMap]);

  // Filtra lista lateral de motoristas
  const filteredThreads = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return threads.filter(t => {
      if (activeFilter === 'sent' && t.sentCount === 0) return false;
      if (activeFilter === 'failed' && t.failedCount === 0) return false;
      if (activeFilter === 'broadcast' && !t.hasBroadcast) return false;
      if (activeFilter === 'automation' && !t.hasAutomation) return false;
      if (activeFilter === 'today' && !t.hasToday) return false;

      if (q) {
        const hay = [
          t.displayName,
          t.phone,
          t.phoneDisplay,
          t.driver?.cpf,
          t.driver?.vehiclePlate,
          t.driver?.city,
          ...t.messages.map(m => m.rendered_body || m.message_body || ''),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [threads, searchTerm, activeFilter]);

  // Mantém sempre uma janela selecionada quando houver motoristas
  useEffect(() => {
    if (filteredThreads.length === 0) {
      setSelectedThreadKey(null);
      return;
    }
    if (!selectedThreadKey || !filteredThreads.some(t => t.threadKey === selectedThreadKey)) {
      setSelectedThreadKey(filteredThreads[0].threadKey);
    }
  }, [filteredThreads, selectedThreadKey]);

  const activeThread = useMemo(
    () => filteredThreads.find(t => t.threadKey === selectedThreadKey) || null,
    [filteredThreads, selectedThreadKey]
  );

  // Rola para a mensagem mais recente ao abrir/trocar de motorista
  useEffect(() => {
    if (activeThread && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeThread?.threadKey, activeThread?.messages.length]);

  // Agrupa mensagens da janela ativa por dia ("Hoje", "Ontem", "DD/MM/AAAA")
  const groupedMessages = useMemo(() => {
    if (!activeThread) return [];
    const groups: Array<{ dateLabel: string; items: WhatsAppQueueItem[] }> = [];
    for (const msg of activeThread.messages) {
      const label = formatDateGroupLabel(getItemTimestampMs(msg));
      const lastGroup = groups[groups.length - 1];
      if (!lastGroup || lastGroup.dateLabel !== label) {
        groups.push({ dateLabel: label, items: [msg] });
      } else {
        lastGroup.items.push(msg);
      }
    }
    return groups;
  }, [activeThread]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await onReload();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleRetryMessage = async (msgId: string) => {
    setRetryingId(msgId);
    try {
      await retryFailedQueueItem(msgId);
      await processQueueItemImmediately(msgId);
      await onReload();
      showToast('Tentativa de reenvio executada!', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Falha ao reenviar mensagem.', 'error');
    } finally {
      setRetryingId(null);
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!window.confirm('Deseja excluir esta mensagem do histórico?')) return;
    setDeletingId(msgId);
    try {
      await deleteQueueItem(msgId);
      await onReload();
      showToast('Registro removido do histórico.', 'info');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyText = async (msg: WhatsAppQueueItem) => {
    try {
      await navigator.clipboard.writeText(msg.rendered_body || msg.message_body || '');
      setCopiedMsgId(msg.id);
      showToast('Texto da mensagem copiado!', 'success');
      window.setTimeout(() => setCopiedMsgId(null), 2000);
    } catch {
      showToast('Não foi possível copiar o texto.', 'error');
    }
  };

  const handleSendQuickFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !quickMessage.trim()) return;
    if (!activeThread.phone || activeThread.phone.replace(/\D/g, '').length < 10) {
      showToast('Número de WhatsApp inválido para este motorista.', 'warning');
      return;
    }

    setIsSendingQuick(true);
    try {
      const result = await enqueueAndDispatchMessage({
        phone: activeThread.phone,
        recipientName: activeThread.displayName,
        driverId: activeThread.driver?.id,
        renderedBody: quickMessage.trim(),
        metadata: {
          source: 'driver_history_window_followup',
          driverName: activeThread.displayName,
        },
      });
      setQuickMessage('');
      await onReload();
      if (isSentSuccess(result.status)) {
        showToast(`Mensagem enviada para ${activeThread.displayName}!`, 'success');
      } else {
        showToast(result.error_message || 'Falha ao enviar mensagem. Verifique a conexão.', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Erro ao enviar mensagem.', 'error');
    } finally {
      setIsSendingQuick(false);
    }
  };

  const formatWaWebLink = (phone: string) => {
    const digits = (phone || '').replace(/\D/g, '');
    if (!digits) return '#';
    const full = digits.startsWith('55') && digits.length > 11 ? digits : `55${digits}`;
    return `https://wa.me/${full}`;
  };

  const filterCounts = useMemo(
    () => ({
      all: threads.length,
      sent: threads.filter(t => t.sentCount > 0).length,
      failed: threads.filter(t => t.failedCount > 0).length,
      broadcast: threads.filter(t => t.hasBroadcast).length,
      automation: threads.filter(t => t.hasAutomation).length,
      today: threads.filter(t => t.hasToday).length,
    }),
    [threads]
  );

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm overflow-hidden flex flex-col h-[74vh] min-h-[560px]">
      {/* Barra Superior de Resumo */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
              Histórico de Mensagens por Motorista
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {threads.length} janela(s) de motoristas · {queue.length} mensagem(ns) disparada(s) pelo sistema
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-emerald-500' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {/* Corpo Split-View: Esquerda (Motoristas) | Direita (Janela Exclusiva do Motorista) */}
      <div className="flex-1 flex overflow-hidden">
        {/* SIDEBAR ESQUERDA: LISTA DE MOTORISTAS */}
        <div
          className={`w-full md:w-[340px] lg:w-[380px] shrink-0 border-r border-slate-200 dark:border-slate-800 flex flex-col bg-white dark:bg-[#0d1526] ${
            mobileShowChat ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Busca + Filtros */}
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Buscar motorista, telefone, placa ou texto..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500 outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'all', label: `Todos (${filterCounts.all})` },
                  { id: 'today', label: `Hoje (${filterCounts.today})` },
                  { id: 'broadcast', label: `Cargas (${filterCounts.broadcast})` },
                  { id: 'automation', label: `Automáticos (${filterCounts.automation})` },
                  { id: 'failed', label: `Falhas (${filterCounts.failed})` },
                ] as Array<{ id: HistoryFilterKey; label: string }>
              ).map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFilter(f.id)}
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border transition cursor-pointer ${
                    activeFilter === f.id
                      ? f.id === 'failed'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Lista de Janelas (1 por Motorista) */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredThreads.length === 0 ? (
              <div className="p-8 text-center">
                <MessageSquare className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Nenhuma conversa disparada encontrada.
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Assim que o sistema enviar mensagens automáticas, manuais ou divulgações de carga, cada motorista terá sua própria janela aqui.
                </p>
              </div>
            ) : (
              filteredThreads.map(thread => {
                const isSelected = activeThread?.threadKey === thread.threadKey;
                const lastPreview = (thread.lastMessage.rendered_body || thread.lastMessage.message_body || '')
                  .replace(/\s+/g, ' ')
                  .trim();

                return (
                  <button
                    key={thread.threadKey}
                    type="button"
                    onClick={() => {
                      setSelectedThreadKey(thread.threadKey);
                      setMobileShowChat(true);
                    }}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/35 border-l-4 border-l-emerald-500'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 border-l-4 border-l-transparent'
                    }`}
                  >
                    {/* Avatar com iniciais */}
                    <div className="relative shrink-0">
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-black ${
                          isSelected
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {getInitials(thread.displayName)}
                      </div>
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-[#0d1526] flex items-center justify-center ${
                          thread.lastMessage.status === 'failed'
                            ? 'bg-rose-500'
                            : isSentSuccess(thread.lastMessage.status)
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                        }`}
                      />
                    </div>

                    {/* Info do motorista + última mensagem */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                          {thread.displayName}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {formatListTimestamp(thread.lastTimestampMs)}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono truncate">{thread.phoneDisplay}</span>
                        {thread.driver?.vehiclePlate && (
                          <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[9.5px] font-mono font-bold text-slate-600 dark:text-slate-300 shrink-0">
                            {thread.driver.vehiclePlate}
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {lastPreview || '(Sem texto)'}
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          {thread.failedCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-400">
                              {thread.failedCount} ⚠
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                            {thread.messages.length}
                          </span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* PAINEL DIREITO: JANELA EXCLUSIVA DO MOTORISTA SELECIONADO */}
        <div
          className={`flex-1 flex flex-col bg-[#efeae2] dark:bg-[#0b141a] overflow-hidden ${
            !mobileShowChat ? 'hidden md:flex' : 'flex'
          }`}
        >
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-3">
                <MessageSquare className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-black text-slate-700 dark:text-slate-200">
                Selecione um motorista à esquerda
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                Cada motorista possui sua janela individual com todo o histórico cronológico de mensagens disparadas pelo sistema Transcunha.
              </p>
            </div>
          ) : (
            <>
              {/* Header da Janela do Motorista */}
              <div className="px-4 py-3 bg-white dark:bg-[#111b21] border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowChat(false)}
                    className="md:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-emerald-600 to-teal-600 text-white flex items-center justify-center text-xs font-black shrink-0">
                    {getInitials(activeThread.displayName)}
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-black text-slate-900 dark:text-white truncate">
                        {activeThread.displayName}
                      </h3>
                      {activeThread.isRegisteredDriver ? (
                        <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          {activeThread.driver?.classification || 'Motorista'}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                          Avulso
                        </span>
                      )}
                    </div>

                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700 dark:text-slate-300">
                        <Phone className="w-3 h-3 text-emerald-500" />
                        {activeThread.phoneDisplay}
                      </span>
                      {activeThread.driver?.vehiclePlate && (
                        <span className="inline-flex items-center gap-1 font-mono font-semibold">
                          <Truck className="w-3 h-3 text-indigo-400" />
                          {activeThread.driver.vehiclePlate}
                          {activeThread.driver.vehicleSetType ? ` · ${activeThread.driver.vehicleSetType}` : ''}
                        </span>
                      )}
                      {activeThread.driver?.city && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-sky-400" />
                          {[activeThread.driver.city, activeThread.driver.state].filter(Boolean).join('/')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-bold mr-1">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      {activeThread.sentCount} enviada(s)
                    </span>
                    {activeThread.failedCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400">
                        {activeThread.failedCount} falha(s)
                      </span>
                    )}
                  </div>

                  {activeThread.phone && (
                    <a
                      href={formatWaWebLink(activeThread.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
                      title="Abrir conversa no WhatsApp Web"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">WhatsApp Web</span>
                    </a>
                  )}
                </div>
              </div>

              {/* Área de Mensagens da Janela */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
                {groupedMessages.map(group => (
                  <div key={group.dateLabel} className="space-y-3">
                    <div className="flex justify-center">
                      <span className="px-3 py-1 rounded-full bg-white/90 dark:bg-[#182229] text-[10.5px] font-bold text-slate-600 dark:text-slate-300 shadow-xs border border-slate-200/60 dark:border-slate-700/60">
                        {group.dateLabel}
                      </span>
                    </div>

                    {group.items.map(msg => {
                      const ts = getItemTimestampMs(msg);
                      const timeStr = ts
                        ? new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
                        : '';
                      const originInfo = getOriginTagInfo(msg, shipmentMap, cargoMap);
                      const isFailed = msg.status === 'failed';
                      const isPending = msg.status === 'pending' || msg.status === 'processing';
                      const bodyText = msg.rendered_body || msg.message_body || '';

                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div
                            className={`max-w-[92%] sm:max-w-[78%] rounded-2xl rounded-tr-none shadow-sm border overflow-hidden ${
                              isFailed
                                ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800/80 text-slate-900 dark:text-rose-100'
                                : 'bg-[#d9fdd3] dark:bg-[#005c4b] border-emerald-300/60 dark:border-emerald-700/60 text-slate-900 dark:text-white'
                            }`}
                          >
                            {/* Etiqueta de origem do disparo */}
                            <div
                              className={`px-3.5 py-1.5 text-[10px] font-extrabold flex items-center justify-between gap-2 border-b ${
                                isFailed
                                  ? 'bg-rose-100/80 dark:bg-rose-900/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                                  : 'bg-black/5 dark:bg-black/20 border-black/5 dark:border-white/10 text-emerald-900 dark:text-emerald-200'
                              }`}
                            >
                              <span className="inline-flex items-center gap-1.5 truncate">
                                {originInfo.kind === 'broadcast' && <Sparkles className="w-3 h-3 shrink-0" />}
                                {originInfo.kind === 'automation' && <Zap className="w-3 h-3 shrink-0" />}
                                {originInfo.kind === 'manual' && <Send className="w-3 h-3 shrink-0" />}
                                <span className="truncate">{originInfo.label}</span>
                              </span>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleCopyText(msg)}
                                  className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 transition cursor-pointer"
                                  title="Copiar texto da mensagem"
                                >
                                  {copiedMsgId === msg.id ? (
                                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-300" />
                                  ) : (
                                    <Copy className="w-3 h-3 opacity-70" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === msg.id}
                                  onClick={() => handleDeleteMessage(msg.id)}
                                  className="p-1 rounded hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 transition cursor-pointer"
                                  title="Excluir do histórico"
                                >
                                  <Trash2 className="w-3 h-3 opacity-70" />
                                </button>
                              </div>
                            </div>

                            {/* Corpo da Mensagem */}
                            <div className="px-3.5 py-2.5 space-y-2">
                              {msg.media_url && (
                                <a
                                  href={msg.media_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-black/5 dark:bg-black/25 hover:bg-black/10 text-xs font-bold transition"
                                >
                                  <Paperclip className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">
                                    {msg.media_filename || 'Documento anexado'}
                                  </span>
                                  <ExternalLink className="w-3 h-3 shrink-0 ml-auto opacity-75" />
                                </a>
                              )}

                              <div className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                                {bodyText}
                              </div>

                              {isFailed && msg.error_message && (
                                <div className="p-2 rounded-lg bg-rose-200/60 dark:bg-rose-900/60 text-[11px] text-rose-900 dark:text-rose-200 flex items-start gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                  <span>{msg.error_message}</span>
                                </div>
                              )}

                              {/* Rodapé da bolha: status + hora + botão reenviar */}
                              <div className="flex items-center justify-between gap-3 pt-1">
                                {(isFailed || isPending) ? (
                                  <button
                                    type="button"
                                    disabled={retryingId === msg.id}
                                    onClick={() => handleRetryMessage(msg.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-bold transition cursor-pointer disabled:opacity-50"
                                  >
                                    {retryingId === msg.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <RefreshCw className="w-3 h-3" />
                                    )}
                                    <span>{retryingId === msg.id ? 'Reenviando...' : 'Reenviar agora'}</span>
                                  </button>
                                ) : (
                                  <span className="text-[10px] opacity-65">
                                    {msg.instance_key ? `Via ${msg.instance_key}` : ''}
                                  </span>
                                )}

                                <div className="flex items-center gap-1 text-[10px] opacity-80 font-mono">
                                  <span>{timeStr}</span>
                                  {msg.status === 'read' && <CheckCheck className="w-3.5 h-3.5 text-sky-400" />}
                                  {msg.status === 'delivered' && <CheckCheck className="w-3.5 h-3.5" />}
                                  {msg.status === 'sent' && <Check className="w-3.5 h-3.5" />}
                                  {isPending && <Clock className="w-3 h-3 animate-spin" />}
                                  {isFailed && <AlertTriangle className="w-3 h-3 text-rose-500" />}
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              {/* Campo de Envio Rápido na Janela do Motorista */}
              <form
                onSubmit={handleSendQuickFollowUp}
                className="p-3 bg-white dark:bg-[#111b21] border-t border-slate-200 dark:border-slate-800 flex items-end gap-2 shrink-0"
              >
                <div className="flex-1">
                  <textarea
                    rows={1}
                    value={quickMessage}
                    onChange={e => setQuickMessage(e.target.value)}
                    disabled={isSendingQuick || !isConnected}
                    data-no-uppercase="true"
                    placeholder={
                      isConnected
                        ? `Enviar nova mensagem para ${activeThread.displayName.split(' ')[0]}...`
                        : 'Conecte o WhatsApp para enviar mensagens por aqui...'
                    }
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (quickMessage.trim() && isConnected && !isSendingQuick) {
                          void handleSendQuickFollowUp(e as any);
                        }
                      }
                    }}
                    className="normal-case w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#202c33] text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 outline-none resize-none max-h-28"
                  />
                  {connectedPhoneDisplay && (
                    <div className="mt-1 text-[10px] text-slate-400 px-1">
                      Remetente: {connectedPhoneDisplay} · Enter envia · Shift+Enter quebra linha
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSendingQuick || !quickMessage.trim() || !isConnected}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer shrink-0 mb-4"
                >
                  {isSendingQuick ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span className="hidden sm:inline">{isSendingQuick ? 'Enviando...' : 'Enviar'}</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default WhatsAppDriverHistoryPanel;
