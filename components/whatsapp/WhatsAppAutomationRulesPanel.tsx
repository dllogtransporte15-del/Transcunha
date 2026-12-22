import React, { useState, useMemo } from 'react';
import {
  MapPin,
  Plus,
  Save,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Wifi,
  WifiOff,
  Building2,
  Users,
  Paperclip,
  SlidersHorizontal,
  X,
  ArrowRight
} from 'lucide-react';
import type { Branch, Client, ExpedidorRecebedor, Cargo } from '../../types';
import type {
  WhatsAppAutomationRule,
  WhatsAppInstance,
  WhatsAppTemplate,
  WhatsAppTriggerEvent
} from '../../types/whatsapp';
import { formatDisplayPhone } from '../../services/whatsappService';
import { BILLING_BRANCH_LIST } from '../../utils/billingBranch';

interface WhatsAppAutomationRulesPanelProps {
  instance: WhatsAppInstance | null;
  rules: WhatsAppAutomationRule[];
  templates: WhatsAppTemplate[];
  branches?: Branch[];
  clients?: Client[];
  locations?: ExpedidorRecebedor[];
  cargos?: Cargo[];
  onSaveRule: (rule: WhatsAppAutomationRule) => Promise<void>;
  onToggleRule: (ruleId: string, isActive: boolean) => Promise<void>;
  onDeleteRule: (ruleId: string) => Promise<void>;
  onGoToConnection?: () => void;
}

const TRIGGER_OPTIONS: Array<{ value: WhatsAppTriggerEvent; label: string; group: string }> = [
  { value: 'shipment.risk_pending', label: 'Gatilho 1 — Aguardando Cadastro e Seguradora (GR)', group: 'Embarques' },
  { value: 'shipment.risk_approved', label: 'Gatilho 2 — Liberado para Carregamento', group: 'Embarques' },
  { value: 'shipment.fiscal_emitted', label: 'Gatilho 3 — Emissão Fiscal & Documentos (PDF)', group: 'Embarques' },
  { value: 'shipment.advance_paid', label: 'Gatilho 4 — Comprovante de Adiantamento', group: 'Embarques' },
  { value: 'shipment.in_transit', label: 'Gatilho 5A — Agendamento ou Troca de NF-e', group: 'Embarques' },
  { value: 'shipment.awaiting_discharge', label: 'Gatilho 5B — Aguardando Descarga & Canhoto', group: 'Embarques' },
  { value: 'shipment.balance_paid', label: 'Gatilho 6 — Quitação de Saldo & Finalização', group: 'Embarques' },
  { value: 'shipment.created', label: 'Aviso de Oferta / Nova Carga', group: 'Cargas' },
  { value: 'risk.reproved', label: 'Aviso de Reprovação no Gerenciamento de Risco', group: 'Risco' }
];

export const WhatsAppAutomationRulesPanel: React.FC<WhatsAppAutomationRulesPanelProps> = ({
  instance,
  rules,
  templates,
  branches = [],
  clients = [],
  locations = [],
  cargos = [],
  onSaveRule,
  onToggleRule,
  onDeleteRule,
  onGoToConnection
}) => {
  const [selectedRuleId, setSelectedRuleId] = useState<string>(rules[0]?.id || '');
  const [editingRule, setEditingRule] = useState<WhatsAppAutomationRule | null>(rules[0] || null);
  const [originInput, setOriginInput] = useState('');
  const [destinationInput, setDestinationInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  const branchOptions = useMemo(() => {
    if (branches.length > 0) {
      return branches.map(b => ({ id: b.id, label: b.name || b.city || b.id }));
    }
    return BILLING_BRANCH_LIST.map(b => ({ id: b.key, label: b.displayValue }));
  }, [branches]);

  const locationSuggestions = useMemo(() => {
    const set = new Set<string>();
    locations.forEach(l => {
      if (l.name) set.add(l.name.trim());
      if (l.city) set.add(l.state ? `${l.city.trim()}, ${l.state.trim()}` : l.city.trim());
    });
    cargos.forEach(c => {
      if (c.origin) set.add(c.origin.trim());
      if (c.originLocation) set.add(c.originLocation.trim());
      if (c.destination) set.add(c.destination.trim());
      if (c.destinationLocation) set.add(c.destinationLocation.trim());
    });
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [locations, cargos]);

  const activeRule = useMemo(() => {
    if (editingRule) return editingRule;
    return rules.find(r => r.id === selectedRuleId) || rules[0] || null;
  }, [editingRule, rules, selectedRuleId]);

  const handleSelectRule = (rule: WhatsAppAutomationRule) => {
    setSelectedRuleId(rule.id);
    setEditingRule({ ...rule });
    setOriginInput('');
    setDestinationInput('');
    setSavedFeedback(false);
  };

  const handleCreateRule = () => {
    const newRule: WhatsAppAutomationRule = {
      id: `rule_${Date.now()}`,
      name: 'Nova Regra por Local',
      description: 'Disparo automático para o motorista nos locais configurados abaixo.',
      is_active: true,
      module: 'shipments',
      trigger_event: 'shipment.risk_approved',
      instance_key: instance?.instance_key,
      template_id: templates[0]?.id,
      recipient_mode: 'driver',
      scope_branch_ids: [],
      scope_client_ids: [],
      scope_origins: [],
      scope_destinations: [],
      send_attachments: true,
      delay_seconds: 2,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    setSelectedRuleId(newRule.id);
    setEditingRule(newRule);
    setSavedFeedback(false);
  };

  const toggleArrayItem = (field: 'scope_branch_ids' | 'scope_client_ids', val: string) => {
    if (!activeRule) return;
    const current = activeRule[field] || [];
    const next = current.includes(val) ? current.filter(v => v !== val) : [...current, val];
    setEditingRule({ ...activeRule, [field]: next });
  };

  const addLocationScope = (field: 'scope_origins' | 'scope_destinations', rawValue: string) => {
    if (!activeRule) return;
    const cleaned = rawValue.trim();
    if (!cleaned) return;
    const current = activeRule[field] || [];
    if (!current.some(v => v.toLowerCase() === cleaned.toLowerCase())) {
      setEditingRule({ ...activeRule, [field]: [...current, cleaned] });
    }
    if (field === 'scope_origins') setOriginInput('');
    else setDestinationInput('');
  };

  const removeLocationScope = (field: 'scope_origins' | 'scope_destinations', valueToRemove: string) => {
    if (!activeRule) return;
    setEditingRule({
      ...activeRule,
      [field]: (activeRule[field] || []).filter(v => v !== valueToRemove)
    });
  };

  const handleSave = async () => {
    if (!activeRule) return;
    setSaving(true);
    try {
      await onSaveRule({
        ...activeRule,
        instance_key: instance?.instance_key || activeRule.instance_key
      });
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!activeRule) return;
    if (!window.confirm(`Deseja excluir a regra "${activeRule.name}"?`)) return;
    await onDeleteRule(activeRule.id);
    const remaining = rules.filter(r => r.id !== activeRule.id);
    if (remaining.length > 0) {
      handleSelectRule(remaining[0]);
    } else {
      setEditingRule(null);
      setSelectedRuleId('');
    }
  };

  const isConnected = instance?.status === 'connected';

  return (
    <div className="space-y-5">
      {/* FAIXA DO WHATSAPP REMETENTE CONECTADO */}
      <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        isConnected
          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70'
          : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800/80'
      }`}>
        <div className="flex items-center gap-3">
          <div className={`p-2.5 rounded-xl shrink-0 ${
            isConnected
              ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
          }`}>
            {isConnected ? <Wifi className="w-5 h-5" /> : <WifiOff className="w-5 h-5" />}
          </div>
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-slate-900 dark:text-white">
              {isConnected
                ? `WhatsApp Remetente Ativo: ${instance?.phone_number ? formatDisplayPhone(instance.phone_number) : instance?.instance_key}`
                : 'WhatsApp Principal Desconectado'}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
              {isConnected
                ? 'Todas as regras ativas abaixo enviarão mensagens automáticas ao motorista usando este WhatsApp conectado.'
                : 'Configure os locais e etapas abaixo, mas conecte seu WhatsApp para que os disparos automáticos sejam entregues.'}
            </p>
          </div>
        </div>
        {!isConnected && onGoToConnection && (
          <button
            type="button"
            onClick={onGoToConnection}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer self-start sm:self-auto"
          >
            <span>Conectar WhatsApp</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* GRID PRINCIPAL: LISTA DE REGRAS + EDITOR DE LOCAIS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* COLUNA ESQUERDA: LISTA DE REGRAS */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Regras de Disparo Automático ({rules.filter(r => r.is_active).length}/{rules.length} ativas)
            </h3>
            <button
              type="button"
              onClick={handleCreateRule}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova Regra</span>
            </button>
          </div>

          <div className="space-y-2 max-h-[620px] overflow-y-auto pr-1">
            {rules.map(rule => {
              const isSelected = activeRule?.id === rule.id;
              const hasFilters =
                rule.scope_branch_ids.length > 0 ||
                rule.scope_client_ids.length > 0 ||
                rule.scope_origins.length > 0 ||
                rule.scope_destinations.length > 0;

              return (
                <div
                  key={rule.id}
                  onClick={() => handleSelectRule(rule)}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer space-y-2 ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30 ring-2 ring-emerald-500/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {rule.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                        {TRIGGER_OPTIONS.find(t => t.value === rule.trigger_event)?.label || rule.trigger_event}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleRule(rule.id, !rule.is_active);
                        if (activeRule?.id === rule.id) {
                          setEditingRule({ ...activeRule, is_active: !rule.is_active });
                        }
                      }}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase transition cursor-pointer shrink-0 ${
                        rule.is_active
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {rule.is_active ? 'Ativa' : 'Pausada'}
                    </button>
                  </div>

                  {/* Badges de escopo de locais */}
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                    {!hasFilters ? (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        Todos os locais e filiais
                      </span>
                    ) : (
                      <>
                        {rule.scope_branch_ids.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                            {rule.scope_branch_ids.length} filial(is)
                          </span>
                        )}
                        {rule.scope_origins.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            Origem: {rule.scope_origins.slice(0, 2).join(', ')}{rule.scope_origins.length > 2 ? '...' : ''}
                          </span>
                        )}
                        {rule.scope_destinations.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                            Destino: {rule.scope_destinations.slice(0, 2).join(', ')}{rule.scope_destinations.length > 2 ? '...' : ''}
                          </span>
                        )}
                        {rule.scope_client_ids.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            {rule.scope_client_ids.length} cliente(s)
                          </span>
                        )}
                      </>
                    )}
                    {rule.send_attachments && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                        <Paperclip className="w-2.5 h-2.5" /> Anexos PDF
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* COLUNA DIREITA: EDITOR DE LOCAIS E PARÂMETROS */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-5">
          {!activeRule ? (
            <div className="py-16 text-center text-xs text-slate-400">
              Selecione uma regra à esquerda ou clique em <strong>Nova Regra</strong> para configurar os locais de envio automático.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-5 h-5 text-emerald-500" />
                  <div>
                    <h4 className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
                      Configurar Locais &amp; Disparo Automático
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Destinatário: <strong>Motorista do embarque</strong> • Deixe filtros vazios para disparar em todos os locais.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="p-2 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    title="Excluir regra"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {savedFeedback ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                    <span>{savedFeedback ? 'Salvo!' : saving ? 'Salvando...' : 'Salvar Regra'}</span>
                  </button>
                </div>
              </div>

              {/* NOME, ETAPA E MODELO */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                    Nome da Regra
                  </label>
                  <input
                    type="text"
                    value={activeRule.name}
                    onChange={(e) => setEditingRule({ ...activeRule, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                    Etapa / Momento do Disparo
                  </label>
                  <select
                    value={activeRule.trigger_event}
                    onChange={(e) => setEditingRule({ ...activeRule, trigger_event: e.target.value as WhatsAppTriggerEvent })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    {TRIGGER_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                    Modelo de Mensagem (Template)
                  </label>
                  <select
                    value={activeRule.template_id || ''}
                    onChange={(e) => setEditingRule({ ...activeRule, template_id: e.target.value || undefined })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="">Padrão automático da etapa</option>
                    {templates.map(t => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end gap-4 pb-1.5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeRule.is_active}
                      onChange={(e) => setEditingRule({ ...activeRule, is_active: e.target.checked })}
                      className="w-4 h-4 rounded text-emerald-600"
                    />
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Regra Ativa</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeRule.send_attachments}
                      onChange={(e) => setEditingRule({ ...activeRule, send_attachments: e.target.checked })}
                      className="w-4 h-4 rounded text-emerald-600"
                    />
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Enviar PDFs/Comprovantes</span>
                  </label>
                </div>
              </div>

              {/* FILTRO 1: FILIAIS */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-blue-500" />
                    Filiais Habilitadas ({activeRule.scope_branch_ids.length === 0 ? 'Todas' : activeRule.scope_branch_ids.length})
                  </span>
                  {activeRule.scope_branch_ids.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setEditingRule({ ...activeRule, scope_branch_ids: [] })}
                      className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Liberar Todas
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {branchOptions.map(b => {
                    const selected = activeRule.scope_branch_ids.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => toggleArrayItem('scope_branch_ids', b.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                          selected
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-blue-400'
                        }`}
                      >
                        {b.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* FILTRO 2: LOCAIS DE ORIGEM E DESTINO */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2">
                  <span className="text-[11px] font-black uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-500" />
                    Locais / Cidades de Origem ({activeRule.scope_origins.length === 0 ? 'Todos' : activeRule.scope_origins.length})
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      list="wa-rules-locations-datalist"
                      value={originInput}
                      onChange={(e) => setOriginInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addLocationScope('scope_origins', originInput);
                        }
                      }}
                      placeholder="Ex: Paranaguá, Fazenda..."
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => addLocationScope('scope_origins', originInput)}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeRule.scope_origins.length === 0 ? (
                      <span className="text-[11px] text-slate-400">Todas as origens</span>
                    ) : (
                      activeRule.scope_origins.map(loc => (
                        <span key={loc} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">
                          {loc}
                          <button type="button" onClick={() => removeLocationScope('scope_origins', loc)} className="hover:text-rose-500 cursor-pointer">
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2">
                  <span className="text-[11px] font-black uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-purple-500" />
                    Locais / Cidades de Destino ({activeRule.scope_destinations.length === 0 ? 'Todos' : activeRule.scope_destinations.length})
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      list="wa-rules-locations-datalist"
                      value={destinationInput}
                      onChange={(e) => setDestinationInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addLocationScope('scope_destinations', destinationInput);
                        }
                      }}
                      placeholder="Ex: Santos, Porto..."
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => addLocationScope('scope_destinations', destinationInput)}
                      className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeRule.scope_destinations.length === 0 ? (
                      <span className="text-[11px] text-slate-400">Todos os destinos</span>
                    ) : (
                      activeRule.scope_destinations.map(loc => (
                        <span key={loc} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200">
                          {loc}
                          <button type="button" onClick={() => removeLocationScope('scope_destinations', loc)} className="hover:text-rose-500 cursor-pointer">
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <datalist id="wa-rules-locations-datalist">
                {locationSuggestions.map(item => (
                  <option key={item} value={item} />
                ))}
              </datalist>

              {/* FILTRO 3: CLIENTES (OPCIONAL) */}
              {clients.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black uppercase text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-amber-500" />
                      Clientes / Embarcadores ({activeRule.scope_client_ids.length === 0 ? 'Todos' : activeRule.scope_client_ids.length})
                    </span>
                    {activeRule.scope_client_ids.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setEditingRule({ ...activeRule, scope_client_ids: [] })}
                        className="text-[10px] font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                      >
                        Liberar Todos
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                    {clients.map(c => {
                      const selected = activeRule.scope_client_ids.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleArrayItem('scope_client_ids', c.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                            selected
                              ? 'bg-amber-600 text-white border-amber-600'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                          }`}
                        >
                          {c.nomeFantasia || c.razaoSocial}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/60 text-[11px] text-blue-900 dark:text-blue-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                <span>
                  Quando um embarque atingir a etapa selecionada e atender aos filtros de filial, cliente, origem e destino configurados acima, o sistema disparará automaticamente a mensagem ao <strong>motorista</strong> pelo WhatsApp conectado.
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
