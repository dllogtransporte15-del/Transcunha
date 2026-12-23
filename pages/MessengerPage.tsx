import React, { useState, useEffect, useMemo } from 'react';
import type { Shipment, Cargo, Client, Driver, User, Branch, ExpedidorRecebedor } from '../types';
import {
  Send,
  Smartphone,
  Clock,
  FileText,
  RefreshCw,
  Server,
  SlidersHorizontal,
  MessageSquare,
  AlertTriangle,
  Users
} from 'lucide-react';
import {
  getWhatsAppInstance,
  hydrateGatewayConfigFromCloud,
  syncWhatsAppInstanceFromGateway,
  enqueueWhatsAppMessage,
  getWhatsAppQueue,
  getWhatsAppTemplates,
  saveWhatsAppTemplate,
  deleteWhatsAppTemplate,
  getWhatsAppAutomationRules,
  saveWhatsAppAutomationRule,
  toggleWhatsAppAutomationRule,
  deleteWhatsAppAutomationRule,
  sanitizePhoneNumber,
  formatDisplayPhone,
  subscribeToWhatsAppRealtime,
  testGatewayHealth,
  appendTranscunhaAppFooter
} from '../services/whatsappService';
import type {
  WhatsAppInstance,
  WhatsAppQueueItem,
  WhatsAppTemplate,
  WhatsAppAutomationRule
} from '../types/whatsapp';
import { useToast } from '../hooks/useToast';
import { WhatsAppConnectionCard } from '../components/whatsapp/WhatsAppConnectionCard';
import { WhatsAppAutomationRulesPanel } from '../components/whatsapp/WhatsAppAutomationRulesPanel';
import { WhatsAppTemplateEditor } from '../components/whatsapp/WhatsAppTemplateEditor';
import { WhatsAppLogsTable } from '../components/whatsapp/WhatsAppLogsTable';
import { WhatsAppDriverHistoryPanel } from '../components/whatsapp/WhatsAppDriverHistoryPanel';
import { WhatsAppLiveTestModal } from '../components/whatsapp/WhatsAppLiveTestModal';

interface MessengerPageProps {
  shipments: Shipment[];
  cargos: Cargo[];
  clients: Client[];
  drivers: Driver[];
  users: User[];
  branches?: Branch[];
  locations?: ExpedidorRecebedor[];
  currentUser: User | null;
}

export const MessengerPage: React.FC<MessengerPageProps> = ({
  shipments,
  cargos,
  clients,
  drivers,
  branches = [],
  locations = [],
  currentUser
}) => {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<'connection' | 'rules' | 'send' | 'templates' | 'drivers_history' | 'history'>('connection');

  // Instance, Rules, Queue & Templates
  const [instance, setInstance] = useState<WhatsAppInstance | null>(null);
  const [rules, setRules] = useState<WhatsAppAutomationRule[]>([]);
  const [queue, setQueue] = useState<WhatsAppQueueItem[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Gateway health
  const [isGatewayOnline, setIsGatewayOnline] = useState<boolean | null>(null);
  const [gatewayVersion, setGatewayVersion] = useState<string | null>(null);

  // Test modal
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [selectedTemplateForTest, setSelectedTemplateForTest] = useState<WhatsAppTemplate | null>(null);

  // Quick Manual Send State
  const [recipientType, setRecipientType] = useState<'driver' | 'client' | 'manual'>('driver');
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [manualPhone, setManualPhone] = useState<string>('');
  const [recipientName, setRecipientName] = useState<string>('');
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [messageBody, setMessageBody] = useState<string>('');
  const [isSending, setIsSending] = useState(false);

  const loadData = async () => {
    try {
      setIsRefreshing(true);
      // Garante que a configuração compartilhada no Supabase seja carregada antes de consultar o gateway
      await hydrateGatewayConfigFromCloud(true);
      const [inst, q, tpls, rls, health] = await Promise.all([
        getWhatsAppInstance(),
        getWhatsAppQueue(),
        getWhatsAppTemplates(),
        getWhatsAppAutomationRules(),
        testGatewayHealth().catch(() => ({ success: false, message: 'Servidor Gateway inacessível', version: undefined }))
      ]);
      setInstance(inst);
      setQueue(q);
      setTemplates(tpls);
      setRules(rls);
      setIsGatewayOnline(health.success);
      if (health.version) setGatewayVersion(health.version);

      // Sincroniza estado real com a Evolution API em segundo plano
      syncWhatsAppInstanceFromGateway().then(synced => {
        if (synced) setInstance(synced);
      }).catch(() => null);
    } catch (err) {
      console.warn('Erro ao carregar dados do Mensageiro WhatsApp:', err);
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadData();
    const unsubscribe = subscribeToWhatsAppRealtime((event, payload) => {
      if (event === 'instance_status_changed' && payload?.instance) {
        setInstance(payload.instance);
      }
      if (event === 'rules_updated' && payload?.rules) {
        setRules(payload.rules);
      }
      if (event === 'gateway_config_updated') {
        loadData();
      }
      if (event === 'message_sent' || event === 'message_queued') {
        getWhatsAppQueue().then(setQueue);
      }
    });
    return () => unsubscribe();
  }, []);

  // Recipient Auto-Fill
  useEffect(() => {
    if (recipientType === 'driver' && selectedDriverId) {
      const d = drivers.find(drv => drv.id === selectedDriverId);
      if (d) {
        setManualPhone(d.phone || '');
        setRecipientName(d.name || '');
      }
    } else if (recipientType === 'client' && selectedClientId) {
      const c = clients.find(cl => cl.id === selectedClientId);
      if (c) {
        setManualPhone(c.phone || '');
        setRecipientName(c.razaoSocial || c.nomeFantasia || '');
      }
    }
  }, [recipientType, selectedDriverId, selectedClientId, drivers, clients]);

  const handleSelectTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    const tpl = templates.find(t => t.id === templateId);
    if (!tpl) return;

    let text = tpl.body_text;
    const targetShipment = shipments.find(s => s.id === selectedShipmentId);
    const targetCargo = cargos.find(c => c.id === targetShipment?.cargoId);
    const driverDisplay = recipientName || targetShipment?.driverName || 'Motorista';

    text = text.replace(/\{\{\s*(motorista_nome|nome_motorista)\s*\}\}/g, driverDisplay);
    text = text.replace(/\{\{\s*numero_carga\s*\}\}/g, targetShipment?.id || 'TC-CARGA');
    text = text.replace(/\{\{\s*origem\s*\}\}/g, targetCargo?.origin || 'Origem');
    text = text.replace(/\{\{\s*destino\s*\}\}/g, targetCargo?.destination || 'Destino');
    text = text.replace(/\{\{\s*mercadoria\s*\}\}/g, targetCargo?.type || 'Carga Geral');
    text = text.replace(/\{\{\s*peso\s*\}\}/g, targetShipment?.shipmentTonnage ? `${targetShipment.shipmentTonnage} Ton` : '32 Ton');
    text = text.replace(/\{\{\s*valor_frete\s*\}\}/g, targetShipment?.driverFreightValue ? targetShipment.driverFreightValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : 'A Combinar');
    text = text.replace(/\{\{\s*valor_adiantamento\s*\}\}/g, targetShipment?.advanceValue ? targetShipment.advanceValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '0,00');
    text = text.replace(/\{\{\s*valor_saldo\s*\}\}/g, targetShipment?.netBalanceValue ? targetShipment.netBalanceValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '0,00');

    setMessageBody(text);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNumber = sanitizePhoneNumber(manualPhone);

    if (!cleanNumber || cleanNumber.length < 10) {
      showToast('Por favor, informe um número de WhatsApp válido com DDD.', 'warning');
      return;
    }
    if (!messageBody.trim()) {
      showToast('O texto da mensagem não pode ficar vazio.', 'warning');
      return;
    }

    setIsSending(true);
    try {
      await enqueueWhatsAppMessage({
        recipientPhone: cleanNumber,
        recipientName: recipientName || undefined,
        shipmentId: selectedShipmentId || undefined,
        templateId: selectedTemplateId || undefined,
        renderedBody: messageBody,
        messageType: 'text'
      });

      const senderLabel = instance?.phone_number ? formatDisplayPhone(instance.phone_number) : 'WhatsApp conectado';
      showToast(`Mensagem enviada para ${formatDisplayPhone(cleanNumber)} via ${senderLabel}!`, 'success');
      setMessageBody('');
      setSelectedTemplateId('');
      await loadData();
    } catch (err: any) {
      showToast(err?.message || 'Erro ao disparar mensagem. Verifique se o WhatsApp está conectado.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveRule = async (rule: WhatsAppAutomationRule) => {
    const saved = await saveWhatsAppAutomationRule(rule);
    setRules(prev => (prev.some(r => r.id === saved.id) ? prev.map(r => (r.id === saved.id ? saved : r)) : [...prev, saved]));
    showToast(`Regra "${saved.name}" salva com sucesso!`, 'success');
  };

  const handleToggleRule = async (ruleId: string, isActive: boolean) => {
    const saved = await toggleWhatsAppAutomationRule(ruleId, isActive);
    if (saved) {
      setRules(prev => prev.map(r => (r.id === saved.id ? saved : r)));
      showToast(isActive ? `Regra "${saved.name}" ativada.` : `Regra "${saved.name}" pausada.`, 'info');
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    await deleteWhatsAppAutomationRule(ruleId);
    setRules(prev => prev.filter(r => r.id !== ruleId));
    showToast('Regra removida.', 'info');
  };

  const handleSaveTemplate = async (template: WhatsAppTemplate) => {
    const saved = await saveWhatsAppTemplate(template);
    setTemplates(prev => (prev.some(t => t.id === saved.id) ? prev.map(t => (t.id === saved.id ? saved : t)) : [...prev, saved]));
    showToast('Modelo de mensagem salvo!', 'success');
  };

  const handleDeleteTemplate = async (templateId: string) => {
    await deleteWhatsAppTemplate(templateId);
    setTemplates(prev => prev.filter(t => t.id !== templateId));
    showToast('Modelo removido.', 'info');
  };

  const isConnected = instance?.status === 'connected';
  const connectedPhoneDisplay = isConnected && instance?.phone_number
    ? formatDisplayPhone(instance.phone_number)
    : 'Nenhum número conectado';

  const activeRulesCount = useMemo(() => rules.filter(r => r.is_active).length, [rules]);

  const uniqueDriversHistoryCount = useMemo(() => {
    const keys = new Set<string>();
    for (const q of queue) {
      if (q.driver_id) {
        keys.add(`drv:${q.driver_id}`);
      } else {
        const digits = String(q.recipient_phone || q.phone_number || '').replace(/\D/g, '');
        const tail = digits.length >= 8 ? digits.slice(-8) : digits;
        keys.add(tail ? `tel:${tail}` : `id:${q.id}`);
      }
    }
    return keys.size;
  }, [queue]);

  return (
    <div className="space-y-6">
      {/* BANNER SUPERIOR DO MENSAGEIRO */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950 border border-emerald-500/20 p-6 sm:p-7 shadow-2xl text-white">
        <div className="absolute -top-24 -right-24 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <div className="p-3.5 bg-gradient-to-tr from-emerald-600 to-teal-500 rounded-2xl shadow-lg shadow-emerald-600/30">
              <MessageSquare className="w-7 h-7 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                  Mensageiro WhatsApp
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  ORACLE 24/7
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-300 mt-1 flex items-center gap-2 flex-wrap">
                <span>WhatsApp conectado:</span>
                <span className={`font-extrabold px-2.5 py-0.5 rounded-lg border text-xs sm:text-sm ${
                  isConnected
                    ? 'text-emerald-300 bg-emerald-950/80 border-emerald-500/30'
                    : 'text-amber-300 bg-amber-950/60 border-amber-500/30'
                }`}>
                  {connectedPhoneDisplay}
                </span>
              </p>
            </div>
          </div>

          {/* STATUS DO GATEWAY E DA LINHA */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('connection')}
              className="flex items-center gap-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl px-3.5 py-2.5 backdrop-blur-md transition cursor-pointer text-left"
              title="Gerenciar servidor Evolution API na Oracle Cloud"
            >
              <Server className="w-4 h-4 text-slate-300" />
              <div>
                <span className="text-[10px] font-semibold text-slate-400 block uppercase tracking-wider">Servidor Gateway</span>
                <div className="flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${
                    isGatewayOnline === true ? 'bg-emerald-400' : isGatewayOnline === false ? 'bg-rose-400' : 'bg-amber-400'
                  }`} />
                  <span className={`text-xs font-black ${
                    isGatewayOnline === true ? 'text-emerald-400' : isGatewayOnline === false ? 'text-rose-400' : 'text-amber-400'
                  }`}>
                    {isGatewayOnline === true ? `Online (${gatewayVersion || 'v2'})` : isGatewayOnline === false ? 'Offline / Configurar' : 'Verificando...'}
                  </span>
                </div>
              </div>
            </button>

            <div className="flex items-center gap-3 bg-white/5 border border-white/10 rounded-2xl px-3.5 py-2.5 backdrop-blur-md">
              <span className="relative flex h-3 w-3">
                {isConnected ? (
                  <>
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
                  </>
                ) : (
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-500" />
                )}
              </span>
              <div>
                <span className="text-[10px] font-semibold text-slate-400 block uppercase tracking-wider">Sessão WhatsApp</span>
                <span className={`text-xs font-black ${isConnected ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {isConnected ? 'Conectado & Operante' : 'Desconectado'}
                </span>
              </div>
              <button
                type="button"
                onClick={loadData}
                disabled={isRefreshing}
                title="Sincronizar status real"
                className="p-1.5 hover:bg-white/10 rounded-lg transition text-slate-300 hover:text-white cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-emerald-400' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        {/* ABAS DE NAVEGAÇÃO */}
        <div className="mt-6 pt-4 border-t border-slate-700/60 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('connection')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all whitespace-nowrap cursor-pointer ${
              activeTab === 'connection'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>Conexão WhatsApp</span>
            {!isConnected && <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all whitespace-nowrap cursor-pointer ${
              activeTab === 'rules'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Locais &amp; Regras Automáticas ({activeRulesCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('send')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all whitespace-nowrap cursor-pointer ${
              activeTab === 'send'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Send className="w-4 h-4" />
            <span>Disparo Manual</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('templates')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all whitespace-nowrap cursor-pointer ${
              activeTab === 'templates'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Modelos ({templates.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('drivers_history')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all whitespace-nowrap cursor-pointer ${
              activeTab === 'drivers_history'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Histórico por Motorista ({uniqueDriversHistoryCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all whitespace-nowrap cursor-pointer ${
              activeTab === 'history'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>Fila &amp; Logs ({queue.length})</span>
          </button>
        </div>
      </div>

      {/* ABA 1: CONEXÃO REAL WHATSAPP (QR CODE / CÓDIGO DE PAREAMENTO / ORACLE CLOUD) */}
      {activeTab === 'connection' && instance && (
        <WhatsAppConnectionCard
          instance={instance}
          currentUser={currentUser}
          onInstanceUpdated={(updated) => setInstance(updated)}
          onGatewayHealthChange={(online, version) => {
            setIsGatewayOnline(online);
            if (version) setGatewayVersion(version);
          }}
        />
      )}

      {/* ABA 2: LOCAIS & REGRAS DE DISPARO AUTOMÁTICO */}
      {activeTab === 'rules' && (
        <WhatsAppAutomationRulesPanel
          instance={instance}
          rules={rules}
          templates={templates}
          branches={branches}
          clients={clients}
          locations={locations}
          cargos={cargos}
          onSaveRule={handleSaveRule}
          onToggleRule={handleToggleRule}
          onDeleteRule={handleDeleteRule}
          onGoToConnection={() => setActiveTab('connection')}
        />
      )}

      {/* ABA 3: DISPARO MANUAL */}
      {activeTab === 'send' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-5">
            {!isConnected && (
              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Conecte seu WhatsApp na aba <strong>Conexão WhatsApp</strong> antes de disparar mensagens reais.</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('connection')}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold whitespace-nowrap cursor-pointer"
                >
                  Conectar
                </button>
              </div>
            )}

            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4 flex-wrap gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Send className="w-5 h-5 text-emerald-600" />
                  Disparo Manual pelo WhatsApp Conectado
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Remetente atual: <strong>{connectedPhoneDisplay}</strong>
                </p>
              </div>

              <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setRecipientType('driver')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${recipientType === 'driver' ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-500'}`}
                >
                  Motorista
                </button>
                <button
                  type="button"
                  onClick={() => setRecipientType('client')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${recipientType === 'client' ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-500'}`}
                >
                  Cliente
                </button>
                <button
                  type="button"
                  onClick={() => setRecipientType('manual')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${recipientType === 'manual' ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-500'}`}
                >
                  Manual
                </button>
              </div>
            </div>

            <form onSubmit={handleSendMessage} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {recipientType === 'driver' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                      Selecionar Motorista
                    </label>
                    <select
                      value={selectedDriverId}
                      onChange={(e) => setSelectedDriverId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium focus:ring-2 focus:ring-emerald-500"
                    >
                      <option value="">Selecione o motorista cadastrado...</option>
                      {drivers.map(d => (
                        <option key={d.id} value={d.id}>{d.name} {d.phone ? `(${d.phone})` : ''}</option>
                      ))}
                    </select>
                  </div>
                )}

                {recipientType === 'client' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                      Selecionar Cliente / Embarcador
                    </label>
                    <select
                      value={selectedClientId}
                      onChange={(e) => setSelectedClientId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium focus:ring-2 focus:ring-emerald-500"
                    >
                      <option value="">Selecione o cliente cadastrado...</option>
                      {clients.map(c => (
                        <option key={c.id} value={c.id}>{c.razaoSocial || c.nomeFantasia} {c.phone ? `(${c.phone})` : ''}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                    Número do WhatsApp (com DDD)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="(35) 99999-9999"
                    value={manualPhone}
                    onChange={(e) => setManualPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                    Vincular a um Embarque (Opcional)
                  </label>
                  <select
                    value={selectedShipmentId}
                    onChange={(e) => setSelectedShipmentId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">Nenhum embarque vinculado</option>
                    {shipments.slice(0, 30).map(s => (
                      <option key={s.id} value={s.id}>
                        {s.id} - {s.driverName || 'Motorista'} ({s.horsePlate || 'Sem Placa'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1.5">
                  Carregar Modelo Rápido
                </label>
                <div className="flex flex-wrap gap-2">
                  {templates.slice(0, 6).map(tpl => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelectTemplate(tpl.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        selectedTemplateId === tpl.id
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400'
                      }`}
                    >
                      {tpl.name}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  Texto da Mensagem
                </label>
                <textarea
                  required
                  rows={6}
                  data-no-uppercase="true"
                  placeholder="Digite aqui a mensagem que será enviada pelo WhatsApp..."
                  value={messageBody}
                  onChange={(e) => setMessageBody(e.target.value)}
                  className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium focus:ring-2 focus:ring-emerald-500 resize-y normal-case"
                />
              </div>

              <div className="pt-2 flex items-center justify-end">
                <button
                  type="submit"
                  disabled={isSending || !isConnected}
                  className="px-6 py-3 rounded-2xl font-bold text-sm bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-lg shadow-emerald-600/30 flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  <span>{isSending ? 'Enviando...' : 'Enviar Mensagem'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Prévia do Balão WhatsApp */}
          <div className="bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3 mb-4">
                <Smartphone className="w-5 h-5 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-800 dark:text-white uppercase tracking-wider">
                  Prévia no WhatsApp
                </h3>
              </div>

              <div className="bg-[#efeae2] dark:bg-[#0b141a] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 min-h-[260px] flex flex-col justify-between">
                <div className="space-y-2">
                  {messageBody ? (
                    <div className="bg-[#d9fdd3] dark:bg-[#005c4b] text-slate-900 dark:text-white p-3.5 rounded-2xl rounded-tr-none shadow-sm text-xs leading-relaxed whitespace-pre-wrap max-w-[92%] ml-auto">
                      {appendTranscunhaAppFooter(messageBody)}
                      <span className="text-[9px] text-slate-500 dark:text-emerald-200/70 block text-right mt-1">
                        {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ✓✓
                      </span>
                    </div>
                  ) : (
                    <div className="text-center text-xs text-slate-400 dark:text-slate-500 py-12">
                      Preencha o formulário para visualizar a mensagem.
                    </div>
                  )}
                </div>
                <div className="text-[10px] text-slate-500 text-center mt-3 pt-2 border-t border-slate-200/60 dark:border-slate-800">
                  Remetente: {connectedPhoneDisplay}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ABA 4: EDITOR DE MODELOS (TEMPLATES) */}
      {activeTab === 'templates' && (
        <WhatsAppTemplateEditor
          templates={templates}
          onSaveTemplate={handleSaveTemplate}
          onDeleteTemplate={handleDeleteTemplate}
          onOpenTestModal={(tpl) => {
            setSelectedTemplateForTest(tpl);
            setTestModalOpen(true);
          }}
        />
      )}

      {/* ABA 5: HISTÓRICO SEPARADO POR MOTORISTA (1 JANELA POR MOTORISTA) */}
      {activeTab === 'drivers_history' && (
        <WhatsAppDriverHistoryPanel
          queue={queue}
          drivers={drivers}
          shipments={shipments}
          cargos={cargos}
          isConnected={isConnected}
          connectedPhoneDisplay={connectedPhoneDisplay}
          onReload={loadData}
        />
      )}

      {/* ABA 6: FILA & LOGS REAIS COM REENVIO */}
      {activeTab === 'history' && (
        <WhatsAppLogsTable
          queue={queue}
          onReload={loadData}
        />
      )}

      <WhatsAppLiveTestModal
        isOpen={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        template={selectedTemplateForTest}
        onSuccess={loadData}
      />
    </div>
  );
};

export default MessengerPage;
