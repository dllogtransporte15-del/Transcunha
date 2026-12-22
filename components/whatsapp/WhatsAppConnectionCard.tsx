import React, { useState, useEffect, useRef } from 'react';
import {
  QrCode,
  Smartphone,
  Wifi,
  WifiOff,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Power,
  ShieldCheck,
  PhoneCall,
  Clock,
  Server,
  X,
  KeyRound,
  Copy,
  Check,
  Cloud,
  Activity,
  Eye,
  EyeOff
} from 'lucide-react';
import type { WhatsAppInstance } from '../../types/whatsapp';
import type { User } from '../../types';
import {
  generateNewQRCode,
  disconnectWhatsApp,
  requestPairingCode,
  formatDisplayPhone,
  getGatewayConfig,
  hydrateGatewayConfigFromCloud,
  saveGatewayConfigToCloud,
  testGatewayHealth,
  checkGatewayConnectionStatus,
  syncWhatsAppInstanceFromGateway,
  syncAllWhatsAppConversationsAndHistory,
  configureInstanceWebhook,
  type WhatsAppGatewayConfig
} from '../../services/whatsappService';

interface WhatsAppConnectionCardProps {
  instance: WhatsAppInstance;
  currentUser?: User | null;
  onInstanceUpdated: (updated: WhatsAppInstance) => void;
  onGatewayHealthChange?: (online: boolean, version?: string) => void;
}

export const WhatsAppConnectionCard: React.FC<WhatsAppConnectionCardProps> = ({
  instance,
  onInstanceUpdated,
  onGatewayHealthChange
}) => {
  const [loading, setLoading] = useState(false);
  const [countdown, setCountdown] = useState<number>(40);
  const [pairingPhone, setPairingPhone] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [generatingPairing, setGeneratingPairing] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [connectMethod, setConnectMethod] = useState<'qr' | 'pairing'>('qr');

  const [showGatewayModal, setShowGatewayModal] = useState(false);
  const [activeGatewayTab, setActiveGatewayTab] = useState<'config' | 'oracle'>('config');
  const [gatewayConfig, setGatewayConfigState] = useState<WhatsAppGatewayConfig>(getGatewayConfig());
  const [showApiKey, setShowApiKey] = useState(false);
  const [gatewayTestResult, setGatewayTestResult] = useState<{ success: boolean; message: string; version?: string; authFailed?: boolean } | null>(null);
  const [testingGateway, setTestingGateway] = useState(false);
  const [gatewayOnline, setGatewayOnline] = useState<boolean | null>(null);
  const [gatewayVersion, setGatewayVersion] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [warningMsg, setWarningMsg] = useState<string | null>(instance.connection_error || null);

  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const instanceStatusRef = useRef(instance.status);
  instanceStatusRef.current = instance.status;

  // Carrega config compartilhada do Supabase, checa saúde real do gateway e sincroniza status real ao abrir a tela
  useEffect(() => {
    let active = true;
    hydrateGatewayConfigFromCloud(true).then(cloudCfg => {
      if (!active) return;
      setGatewayConfigState(cloudCfg);
      testGatewayHealth().then(res => {
        if (!active) return;
        setGatewayOnline(res.success);
        if (res.version) setGatewayVersion(res.version);
        onGatewayHealthChange?.(res.success, res.version);
        if (res.authFailed) {
          setWarningMsg(res.message);
        }
      });

      if (instanceStatusRef.current !== 'qrcode') {
        syncWhatsAppInstanceFromGateway().then(updated => {
          if (!active) return;
          onInstanceUpdated(updated);
          if (updated.connection_error && updated.status !== 'connected') {
            setWarningMsg(updated.connection_error);
          }
        }).catch(() => null);
      }
    });

    // Heartbeat de status real a cada 25s (pausado enquanto exibe QR Code para não interromper a leitura)
    const heartbeat = setInterval(() => {
      if (instanceStatusRef.current === 'qrcode') return;
      syncWhatsAppInstanceFromGateway().then(updated => {
        if (!active) return;
        onInstanceUpdated(updated);
      }).catch(() => null);
    }, 25000);

    return () => {
      active = false;
      clearInterval(heartbeat);
    };
  }, []);

  // Polling rápido durante leitura de QR Code ou Código de Pareamento
  useEffect(() => {
    let countdownTimer: ReturnType<typeof setInterval> | undefined;
    const isWaitingPair = instance.status === 'qrcode' || Boolean(pairingCode);

    if (isWaitingPair && instance.status !== 'connected') {
      if (instance.status === 'qrcode' && countdown > 0) {
        countdownTimer = setInterval(() => {
          setCountdown(prev => prev - 1);
        }, 1000);
      }

      if (!pollingRef.current) {
        pollingRef.current = setInterval(async () => {
          const check = await checkGatewayConnectionStatus();
          if (check.status === 'connected') {
            if (pollingRef.current) {
              clearInterval(pollingRef.current);
              pollingRef.current = null;
            }
            setPairingCode(null);
            setWarningMsg(null);
            const updated = await syncWhatsAppInstanceFromGateway();
            onInstanceUpdated(updated);
            configureInstanceWebhook().catch(() => null);
          }
        }, 2500);
      }
    } else {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    }

    if (countdown === 0 && instance.status === 'qrcode') {
      handleGenerateQR(false);
    }

    return () => {
      if (countdownTimer) clearInterval(countdownTimer);
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [instance.status, countdown, pairingCode]);

  const handleGenerateQR = async (forceNew: boolean = true) => {
    setLoading(true);
    setWarningMsg(null);
    setPairingCode(null);
    setConnectMethod('qr');
    try {
      const res = await generateNewQRCode(forceNew);
      onInstanceUpdated(res.instance);
      setCountdown(40);
      if (res.warning) {
        setWarningMsg(res.warning);
      }
    } catch (err: any) {
      setWarningMsg(err?.message || 'Erro ao gerar QR Code.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestPairing = async () => {
    if (!pairingPhone.trim()) {
      setWarningMsg('Digite o número do WhatsApp com DDD (ex.: 35 99999-9999) para gerar o código.');
      return;
    }
    setGeneratingPairing(true);
    setWarningMsg(null);
    try {
      const res = await requestPairingCode(pairingPhone);
      if (res.success && res.code) {
        setPairingCode(res.code);
      } else {
        setWarningMsg(res.message || 'Não foi possível gerar o código de pareamento.');
      }
    } catch (err: any) {
      setWarningMsg(err?.message || 'Erro ao gerar código de pareamento.');
    } finally {
      setGeneratingPairing(false);
    }
  };

  const handleCopyPairingCode = () => {
    if (!pairingCode) return;
    navigator.clipboard.writeText(pairingCode.replace(/-/g, ''));
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2500);
  };

  const handleDisconnect = async () => {
    if (!window.confirm('Deseja desconectar a sessão atual do WhatsApp? Você poderá conectar qualquer outro número em seguida.')) return;
    setLoading(true);
    setWarningMsg(null);
    setPairingCode(null);
    try {
      const updated = await disconnectWhatsApp();
      onInstanceUpdated(updated);
    } finally {
      setLoading(false);
    }
  };

  const handleTestGateway = async () => {
    setTestingGateway(true);
    const sanitized: WhatsAppGatewayConfig = {
      url: (gatewayConfig.url || '').trim().replace(/\/+$/, ''),
      apiKey: (gatewayConfig.apiKey || '').trim(),
      instanceName: (gatewayConfig.instanceName || '').trim() || 'transcunha_principal'
    };
    setGatewayConfigState(sanitized);
    try {
      const result = await testGatewayHealth(sanitized);
      setGatewayTestResult(result);
      setGatewayOnline(result.success);
      if (result.version) setGatewayVersion(result.version);
      onGatewayHealthChange?.(result.success, result.version);
    } finally {
      setTestingGateway(false);
    }
  };

  const handleSaveGateway = async () => {
    const sanitized: WhatsAppGatewayConfig = {
      url: (gatewayConfig.url || '').trim().replace(/\/+$/, ''),
      apiKey: (gatewayConfig.apiKey || '').trim(),
      instanceName: (gatewayConfig.instanceName || '').trim() || 'transcunha_principal'
    };
    setGatewayConfigState(sanitized);
    setTestingGateway(true);
    setGatewayTestResult(null);

    try {
      // 1. Valida URL + AUTHENTICATION_API_KEY antes de sobrescrever a configuração global na nuvem
      const health = await testGatewayHealth(sanitized);
      setGatewayTestResult(health);
      setGatewayOnline(health.success);
      if (health.version) setGatewayVersion(health.version);
      onGatewayHealthChange?.(health.success, health.version);

      if (!health.success) {
        setWarningMsg(health.message);
        return;
      }

      // 2. Chave autenticada com sucesso -> grava localmente e no banco compartilhado para todos os dispositivos
      const { savedCloud } = await saveGatewayConfigToCloud(sanitized);
      setShowGatewayModal(false);
      setLoading(true);
      setWarningMsg(null);
      try {
        const updated = await syncWhatsAppInstanceFromGateway();
        onInstanceUpdated(updated);
        if (updated.status !== 'connected') {
          const qrRes = await generateNewQRCode(false);
          onInstanceUpdated(qrRes.instance);
          setCountdown(40);
          if (qrRes.warning) setWarningMsg(qrRes.warning);
        }
        if (!savedCloud) {
          setWarningMsg('Conectado neste computador, mas não foi possível salvar a configuração compartilhada no banco.');
        }
      } finally {
        setLoading(false);
      }
    } finally {
      setTestingGateway(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setWarningMsg(null);
    try {
      const [health, updated] = await Promise.all([
        testGatewayHealth(),
        syncWhatsAppInstanceFromGateway()
      ]);
      setGatewayOnline(health.success);
      if (health.version) setGatewayVersion(health.version);
      onGatewayHealthChange?.(health.success, health.version);
      onInstanceUpdated(updated);
      if (updated.status === 'connected') {
        await syncAllWhatsAppConversationsAndHistory({ limit: 150 }).catch(() => null);
      } else if (updated.connection_error) {
        setWarningMsg(updated.connection_error);
      }
    } finally {
      setSyncing(false);
    }
  };

  const isConnected = instance.status === 'connected';
  const isConnecting = instance.status === 'connecting';
  const isQRCode = instance.status === 'qrcode';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* CARD PRINCIPAL DE STATUS REAL */}
      <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-6 sm:p-8 shadow-sm relative overflow-hidden flex flex-col justify-between">
        <div className="space-y-6">
          {/* HEADER */}
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/80 text-emerald-600 dark:text-emerald-400">
                  <Smartphone className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white">
                    {instance.profile_name || instance.name || 'WhatsApp Principal Transcunha'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Conecte qualquer número via QR Code ou Código de Pareamento — a sessão permanece ativa 24/7 no servidor.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 transition-all cursor-pointer"
                title="Verificar estado real na Evolution API"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-500 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Verificando...' : 'Verificar Conexão'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setGatewayConfigState(getGatewayConfig());
                  setGatewayTestResult(null);
                  setActiveGatewayTab('config');
                  setShowGatewayModal(true);
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 transition-all cursor-pointer"
                title="Configurar URL e API Key da Oracle Cloud / Evolution API"
              >
                <Server className="w-3.5 h-3.5 text-blue-500" />
                <span>Servidor Oracle / Gateway</span>
              </button>

              {isConnected ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <Wifi className="w-3.5 h-3.5" />
                  Conectado
                </span>
              ) : isConnecting ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Reconectando...
                </span>
              ) : isQRCode ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                  <Clock className="w-3.5 h-3.5" />
                  Aguardando Pareamento
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                  <WifiOff className="w-3.5 h-3.5" />
                  Desconectado
                </span>
              )}
            </div>
          </div>

          {/* ALERTA REAL DE CONEXÃO / CONFIGURAÇÃO */}
          {warningMsg && !isConnected && (
            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                <span>{warningMsg}</span>
              </div>
              <button type="button" onClick={() => setWarningMsg(null)} className="text-amber-600 hover:text-amber-800 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* MÉTRICAS REAIS DA SESSÃO */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block uppercase">
                WhatsApp Conectado
              </span>
              <p className="text-sm font-black text-slate-900 dark:text-white mt-1 flex items-center gap-1.5">
                <PhoneCall className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="truncate">
                  {isConnected && instance.phone_number
                    ? formatDisplayPhone(instance.phone_number)
                    : 'Nenhum aparelho pareado'}
                </span>
              </p>
              {isConnected && instance.profile_name && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 truncate">
                  Perfil: {instance.profile_name}
                </span>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block uppercase">
                Servidor Gateway (24/7)
              </span>
              <p className="text-sm font-black mt-1 flex items-center gap-1.5">
                <Activity className={`w-4 h-4 shrink-0 ${
                  gatewayOnline === true ? 'text-emerald-500' : gatewayOnline === false ? 'text-rose-500' : 'text-amber-500'
                }`} />
                <span className={
                  gatewayOnline === true
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : gatewayOnline === false
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-600 dark:text-slate-300'
                }>
                  {gatewayOnline === true
                    ? `Online (${gatewayVersion || 'v2'})`
                    : gatewayOnline === false
                      ? 'Offline / Não configurado'
                      : 'Verificando...'}
                </span>
              </p>
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 block mt-0.5 truncate">
                {gatewayConfig.url || 'Defina a URL da Oracle Cloud'}
              </span>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block uppercase">
                Instância & Última Checagem
              </span>
              <p className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300 mt-1 truncate">
                {gatewayConfig.instanceName || instance.instance_key}
              </p>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                {instance.last_heartbeat_at
                  ? `Checado às ${new Date(instance.last_heartbeat_at).toLocaleTimeString('pt-BR')}`
                  : 'Aguardando sincronização'}
              </span>
            </div>
          </div>
        </div>

        {/* BARRA INFERIOR DE AÇÕES */}
        <div className="flex items-center justify-between gap-3 pt-6 mt-6 border-t border-slate-200 dark:border-slate-800 flex-wrap">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Status real via Evolution API v2 (sem simulações) • Persistência 24/7 no PostgreSQL + Redis
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isConnected ? (
              <>
                <button
                  type="button"
                  onClick={() => handleGenerateQR(true)}
                  disabled={loading}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Trocar WhatsApp (Novo QR)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={loading}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>Desconectar</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setConnectMethod('pairing');
                    setWarningMsg(null);
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer border ${
                    connectMethod === 'pairing'
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Código no Celular</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleGenerateQR(true)}
                  disabled={loading}
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-900/20 flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                >
                  <QrCode className="w-4 h-4" />
                  <span>{loading ? 'Gerando QR...' : 'Conectar via QR Code'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* CARD DIREITO: PAREAMENTO REAL (QR CODE OU CÓDIGO DE 8 DÍGITOS) */}
      <div className="bg-gradient-to-br from-slate-900 to-slate-950 rounded-3xl border border-slate-800 p-6 text-white flex flex-col items-center justify-center text-center relative overflow-hidden shadow-lg">
        {isConnected ? (
          <div className="space-y-4 py-4">
            <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-500/40 flex items-center justify-center mx-auto text-emerald-400">
              <CheckCircle2 className="w-10 h-10" />
            </div>
            <div>
              <h4 className="text-base font-black text-white">WhatsApp Conectado</h4>
              <p className="text-sm font-mono font-bold text-emerald-400 mt-1">
                {instance.phone_number ? formatDisplayPhone(instance.phone_number) : 'Sessão ativa'}
              </p>
              <p className="text-xs text-slate-400 max-w-xs mt-1.5">
                Todos os disparos automáticos configurados na aba <strong>Locais &amp; Regras</strong> sairão por este número.
              </p>
            </div>
          </div>
        ) : connectMethod === 'pairing' ? (
          <div className="space-y-4 w-full py-2">
            <div className="w-12 h-12 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center mx-auto text-blue-400">
              <KeyRound className="w-6 h-6" />
            </div>
            <div>
              <h4 className="text-sm font-black text-white">Conectar com Número de Telefone</h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Informe qualquer WhatsApp (com DDD) para receber um código de 8 dígitos.
              </p>
            </div>

            <div className="space-y-2.5 text-left">
              <input
                type="text"
                value={pairingPhone}
                onChange={(e) => setPairingPhone(e.target.value)}
                placeholder="Ex: 35 99999-9999"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700 bg-slate-800/80 text-white text-sm font-bold text-center focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={handleRequestPairing}
                disabled={generatingPairing}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <KeyRound className="w-4 h-4" />
                <span>{generatingPairing ? 'Gerando código...' : 'Gerar Código de Pareamento'}</span>
              </button>
            </div>

            {pairingCode && (
              <div className="p-3.5 rounded-2xl bg-slate-800/90 border border-emerald-500/40 space-y-2">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Digite no WhatsApp → Aparelhos Conectados
                </span>
                <div className="text-2xl font-black font-mono tracking-widest text-emerald-400">
                  {pairingCode}
                </div>
                <button
                  type="button"
                  onClick={handleCopyPairingCode}
                  className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCode ? 'Copiado!' : 'Copiar Código'}</span>
                </button>
              </div>
            )}
          </div>
        ) : (isQRCode || isConnecting) && instance.qr_code_base64 ? (
          <div className="space-y-3.5 py-2 w-full flex flex-col items-center">
            <div className="bg-white p-3 rounded-2xl shadow-inner inline-block">
              <img
                src={instance.qr_code_base64}
                alt="QR Code WhatsApp"
                className="w-48 h-48 object-contain rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-100">
                Escaneie com o WhatsApp desejado
              </p>
              <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                Renova em <span className="font-mono text-amber-300 font-bold">{countdown}s</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleGenerateQR(false)}
              disabled={loading}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-white flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Atualizar QR</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4 py-6">
            <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-slate-400">
              <QrCode className="w-8 h-8" />
            </div>
            <div>
              <h4 className="text-base font-bold text-white">Nenhum Aparelho Conectado</h4>
              <p className="text-xs text-slate-400 max-w-xs mt-1">
                Gere o QR Code ou escolha <strong>Código no Celular</strong> para conectar qualquer WhatsApp.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleGenerateQR(true)}
              disabled={loading}
              className="px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center gap-2 cursor-pointer shadow-md disabled:opacity-50"
            >
              <QrCode className="w-4 h-4" />
              <span>{loading ? 'Conectando ao servidor...' : 'Gerar QR Code'}</span>
            </button>
          </div>
        )}
      </div>

      {/* MODAL DE CONFIGURAÇÃO DO SERVIDOR GATEWAY (ORACLE CLOUD ALWAYS FREE / VPS) */}
      {showGatewayModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-7 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
                  <Cloud className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Servidor Gateway WhatsApp (Sincronizado na Nuvem)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ao salvar aqui, a configuração fica gravada no banco para todos os dispositivos e operadores autorizados.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGatewayModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
              <button
                type="button"
                onClick={() => setActiveGatewayTab('config')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeGatewayTab === 'config'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                1. Credenciais do Servidor
              </button>
              <button
                type="button"
                onClick={() => setActiveGatewayTab('oracle')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeGatewayTab === 'oracle'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                2. Guia Oracle Cloud Always Free
              </button>
            </div>

            {activeGatewayTab === 'config' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                    URL HTTPS da Evolution API
                  </label>
                  <input
                    type="url"
                    data-no-uppercase="true"
                    value={gatewayConfig.url}
                    onChange={(e) => setGatewayConfigState({ ...gatewayConfig, url: e.target.value })}
                    placeholder="https://wa.SEU_IP_ORACLE.sslip.io"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-mono focus:ring-2 focus:ring-blue-500 normal-case"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Em produção na Vercel, você também pode deixar em branco aqui e definir <code>EVOLUTION_API_URL</code> + <code>EVOLUTION_API_KEY</code> nas variáveis de ambiente do servidor.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                      Chave de API (AUTHENTICATION_API_KEY)
                    </label>
                    <div className="relative">
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        name="wa_gateway_secret_key"
                        autoComplete="new-password"
                        autoCorrect="off"
                        spellCheck={false}
                        data-no-uppercase="true"
                        value={gatewayConfig.apiKey}
                        onChange={(e) => setGatewayConfigState({ ...gatewayConfig, apiKey: e.target.value })}
                        placeholder="Cole o AUTHENTICATION_API_KEY da Render"
                        className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-mono focus:ring-2 focus:ring-blue-500 normal-case"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey(prev => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1"
                        title={showApiKey ? 'Ocultar chave' : 'Mostrar chave'}
                      >
                        {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">
                      Nome da Instância
                    </label>
                    <input
                      type="text"
                      data-no-uppercase="true"
                      value={gatewayConfig.instanceName}
                      onChange={(e) => setGatewayConfigState({ ...gatewayConfig, instanceName: e.target.value })}
                      placeholder="transcunha_principal"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-mono focus:ring-2 focus:ring-blue-500 normal-case"
                    />
                  </div>
                </div>

                {gatewayTestResult && (
                  <div className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                    gatewayTestResult.success
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                  }`}>
                    {gatewayTestResult.success
                      ? <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      : <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />}
                    <span>{gatewayTestResult.message}</span>
                  </div>
                )}
              </div>
            )}

            {activeGatewayTab === 'oracle' && (
              <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200">
                  <strong>100% Grátis e 24/7 sem hibernar:</strong> todos os arquivos já estão prontos na pasta <code>deploy-oracle/</code> do repositório (Evolution API v2.2.3 + PostgreSQL + Redis + Caddy SSL).
                </div>
                <ol className="list-decimal list-inside space-y-2 leading-relaxed">
                  <li>Crie uma VM Ubuntu <strong>Always Free</strong> (<code>VM.Standard.A1.Flex</code>) em <strong>cloud.oracle.com</strong>.</li>
                  <li>Na <strong>Default Security List</strong> da Subnet, libere entrada TCP nas portas <strong>80</strong> e <strong>443</strong> (<code>0.0.0.0/0</code>).</li>
                  <li>Conecte via SSH na VM e execute:<br />
                    <code className="block mt-1 p-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px]">
                      git clone https://github.com/dllogtransporte15-del/Transcunha.git &amp;&amp; cd Transcunha/deploy-oracle &amp;&amp; chmod +x setup-oracle.sh &amp;&amp; ./setup-oracle.sh
                    </code>
                  </li>
                  <li>Cole a URL <code>https://wa.SEU_IP.sslip.io</code> e a <code>AUTHENTICATION_API_KEY</code> geradas na aba <strong>1. Credenciais do Servidor</strong>.</li>
                </ol>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              {activeGatewayTab === 'config' ? (
                <button
                  type="button"
                  onClick={handleTestGateway}
                  disabled={testingGateway}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingGateway ? 'animate-spin' : ''}`} />
                  <span>Testar Conexão</span>
                </button>
              ) : <div />}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowGatewayModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Fechar
                </button>
                {activeGatewayTab === 'config' && (
                  <button
                    type="button"
                    onClick={handleSaveGateway}
                    className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-md cursor-pointer"
                  >
                    Salvar &amp; Conectar
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
