import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  MapPin,
  Phone,
  History,
  Search,
  Send,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Truck,
  ShieldCheck,
  Filter,
  Copy,
  Check,
  Loader2,
  PauseCircle,
  Radio,
  Users,
  Home,
  Route,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RefreshCw,
  UserPlus,
} from 'lucide-react';
import { UserProfile, type Cargo, type Client, type Driver, type Product, type Shipment, type User, type Vehicle } from '../types';
import { isDemoUser } from '../auth';
import { geocodeCity } from '../utils/geocoding';
import {
  DEFAULT_HOME_RADIUS_KM,
  DEFAULT_ROUTE_RADIUS_KM,
  buildCargoBroadcastMessage,
  computeRecommendedDrivers,
  formatShipperDisplayName,
  formatShipperPhoneForBroadcast,
  personalizeBroadcastMessageForDriver,
  type BroadcastPresetId,
  type BroadcastShipperContact,
  type RecommendedDriverItem,
} from '../utils/driverRecommendationEngine';
import {
  checkGatewayConnectionStatus,
  enqueueAndDispatchMessage,
  getWhatsAppInstance,
} from '../services/whatsappService';
import { useToast } from '../hooks/useToast';
import ShipmentHistoryModal from './ShipmentHistoryModal';

interface RecommendedDriversModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentCargo: Cargo | null;
  drivers: Driver[];
  shipments: Shipment[];
  cargos: Cargo[];
  vehicles?: Vehicle[];
  products?: Product[];
  clients?: Client[];
  users?: User[];
  currentUser?: User;
}

const SHIPPER_PHONES_STORAGE_KEY = 'transcunha_broadcast_shipper_phones_v1';

type MatchFilterKey =
  | 'all'
  | 'home_origin'
  | 'home_dest'
  | 'similar_route'
  | 'vehicle_ok'
  | 'available'
  | 'gr_enabled';

type SortByKey = 'score' | 'origin_km' | 'dest_km' | 'similar_trips' | 'loyalty';

type DispatchDriverStatus = {
  state: 'idle' | 'sending' | 'sent' | 'failed';
  error?: string;
  sentAt?: string;
};

const PROBABILITY_STYLES = {
  muito_alta: {
    label: 'Muito Alta',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    ring: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
  },
  alta: {
    label: 'Alta',
    badge: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
    ring: 'text-blue-600 dark:text-blue-400',
    bar: 'bg-blue-500',
  },
  media: {
    label: 'Média',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    ring: 'text-amber-600 dark:text-amber-400',
    bar: 'bg-amber-500',
  },
  moderada: {
    label: 'Moderada',
    badge: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
    ring: 'text-slate-600 dark:text-slate-400',
    bar: 'bg-slate-400',
  },
};

const TONE_CLASSES: Record<string, string> = {
  emerald: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/35 dark:text-emerald-300 dark:border-emerald-800/70',
  blue: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/35 dark:text-blue-300 dark:border-blue-800/70',
  indigo: 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-900/35 dark:text-indigo-300 dark:border-indigo-800/70',
  purple: 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/35 dark:text-purple-300 dark:border-purple-800/70',
  amber: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/35 dark:text-amber-300 dark:border-amber-800/70',
  rose: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-900/35 dark:text-rose-300 dark:border-rose-800/70',
  slate: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/60 dark:text-slate-300 dark:border-slate-600',
};

const RecommendedDriversModal: React.FC<RecommendedDriversModalProps> = ({
  isOpen,
  onClose,
  currentCargo,
  drivers,
  shipments,
  cargos,
  vehicles = [],
  products = [],
  users = [],
  currentUser,
}) => {
  const { showToast } = useToast();

  // Estado de geocodificação assíncrona complementar
  const [resolvedOriginCoords, setResolvedOriginCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [resolvedDestCoords, setResolvedDestCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [extraCityCoords, setExtraCityCoords] = useState<Record<string, { lat: number; lng: number }>>({});
  const [isGeocoding, setIsGeocoding] = useState(false);

  // Filtros e ordenação inteligentes
  const [searchTerm, setSearchTerm] = useState('');
  const [matchFilter, setMatchFilter] = useState<MatchFilterKey>('all');
  const [minScore, setMinScore] = useState<number>(0);
  const [sortBy, setSortBy] = useState<SortByKey>('score');
  const [onlyWithWhatsApp, setOnlyWithWhatsApp] = useState(false);
  const [expandedScoreDriverId, setExpandedScoreDriverId] = useState<string | null>(null);
  const [selectedDriverForHistory, setSelectedDriverForHistory] = useState<RecommendedDriverItem | null>(null);

  // Seleção e disparador de mensagem inteligente
  const [selectedDriverIds, setSelectedDriverIds] = useState<Set<string>>(new Set());
  const [mobileView, setMobileView] = useState<'list' | 'dispatcher'>('list');
  const [preset, setPreset] = useState<BroadcastPresetId>('direta_personalizada');
  const [messageTemplate, setMessageTemplate] = useState('');
  const [showPreview, setShowPreview] = useState(true);
  const [delaySeconds, setDelaySeconds] = useState<number>(5);
  const [skipAlreadySentToday, setSkipAlreadySentToday] = useState(true);
  const [copiedText, setCopiedText] = useState(false);

  // Seleção de operadores / embarcadores para constar na divulgação
  const [selectedShipperIds, setSelectedShipperIds] = useState<string[]>([]);
  const [isShipperPickerOpen, setIsShipperPickerOpen] = useState(false);
  const [shipperSearch, setShipperSearch] = useState('');
  const [customShipperPhones, setCustomShipperPhones] = useState<Record<string, string>>(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(SHIPPER_PHONES_STORAGE_KEY) : null;
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  // Status da conexão WhatsApp + execução do lote
  const [waStatus, setWaStatus] = useState<{
    checking: boolean;
    connected: boolean;
    phone?: string;
    instanceName?: string;
  }>({ checking: true, connected: false });

  const [dispatchMap, setDispatchMap] = useState<Record<string, DispatchDriverStatus>>({});
  const [isDispatching, setIsDispatching] = useState(false);
  const [dispatchProgress, setDispatchProgress] = useState<{
    current: number;
    total: number;
    sent: number;
    failed: number;
    currentDriverName?: string;
  }>({ current: 0, total: 0, sent: 0, failed: 0 });

  const cancelDispatchRef = useRef(false);

  // Inicializa mensagem, limpa seleções e verifica WhatsApp ao abrir para uma carga
  useEffect(() => {
    if (!isOpen || !currentCargo) return;

    setSearchTerm('');
    setMatchFilter('all');
    setMinScore(0);
    setSortBy('score');
    setSelectedDriverIds(new Set());
    setDispatchMap({});
    setIsDispatching(false);
    cancelDispatchRef.current = false;
    setPreset('direta_personalizada');
    setMessageTemplate(buildCargoBroadcastMessage(currentCargo, products, 'direta_personalizada'));
    setResolvedOriginCoords(currentCargo.originCoords || null);
    setResolvedDestCoords(currentCargo.destinationCoords || null);
    setIsShipperPickerOpen(false);
    setShipperSearch('');
    // Pré-seleciona o operador logado caso possua telefone cadastrado
    if (currentUser && (currentUser.phone || customShipperPhones[currentUser.id])) {
      setSelectedShipperIds([currentUser.id]);
    } else {
      setSelectedShipperIds([]);
    }

    let cancelled = false;

    const checkWhatsApp = async () => {
      setWaStatus(prev => ({ ...prev, checking: true }));
      try {
        const [inst, gw] = await Promise.all([
          getWhatsAppInstance().catch(() => null),
          checkGatewayConnectionStatus().catch(() => null),
        ]);
        if (cancelled) return;
        const connected = Boolean(gw?.connected || inst?.status === 'connected');
        setWaStatus({
          checking: false,
          connected,
          phone: gw?.phoneNumber || inst?.phone_number || undefined,
          instanceName: inst?.name || undefined,
        });
      } catch {
        if (!cancelled) setWaStatus({ checking: false, connected: false });
      }
    };

    void checkWhatsApp();

    return () => {
      cancelled = true;
    };
  }, [isOpen, currentCargo?.id]);

  // Calcula motoristas recomendados com os raios oficiais (120km endereço / 100km rotas)
  const recommendationResult = useMemo(() => {
    if (!currentCargo || !isOpen) {
      return {
        items: [] as RecommendedDriverItem[],
        originCoords: null,
        destCoords: null,
        unresolvedCities: [] as string[],
      };
    }
    return computeRecommendedDrivers(currentCargo, drivers, shipments, cargos, vehicles, {
      homeRadiusKm: DEFAULT_HOME_RADIUS_KM,
      routeRadiusKm: DEFAULT_ROUTE_RADIUS_KM,
      originCoordsOverride: resolvedOriginCoords,
      destCoordsOverride: resolvedDestCoords,
      extraCityCoords,
    });
  }, [
    currentCargo,
    isOpen,
    drivers,
    shipments,
    cargos,
    vehicles,
    resolvedOriginCoords,
    resolvedDestCoords,
    extraCityCoords,
  ]);

  // Geocodificação assíncrona resiliente caso origem, destino ou cidades de motoristas faltem na tabela offline
  useEffect(() => {
    if (!isOpen || !currentCargo) return;
    let cancelled = false;

    const runAsyncGeocode = async () => {
      const needsOrigin = !recommendationResult.originCoords && Boolean(currentCargo.origin);
      const needsDest = !recommendationResult.destCoords && Boolean(currentCargo.destination);
      const pendingCities = recommendationResult.unresolvedCities
        .filter(c => !(c in extraCityCoords))
        .slice(0, 12);

      if (!needsOrigin && !needsDest && pendingCities.length === 0) return;

      setIsGeocoding(true);
      try {
        if (needsOrigin) {
          const res = await geocodeCity(currentCargo.origin);
          if (!cancelled && res) setResolvedOriginCoords({ lat: res.lat, lng: res.lng });
        }
        if (needsDest) {
          const res = await geocodeCity(currentCargo.destination);
          if (!cancelled && res) setResolvedDestCoords({ lat: res.lat, lng: res.lng });
        }

        if (pendingCities.length > 0) {
          const resolvedBatch: Record<string, { lat: number; lng: number }> = {};
          for (const cityQuery of pendingCities) {
            if (cancelled) break;
            const res = await geocodeCity(cityQuery);
            if (res) {
              resolvedBatch[cityQuery] = { lat: res.lat, lng: res.lng };
            }
          }
          if (!cancelled && Object.keys(resolvedBatch).length > 0) {
            setExtraCityCoords(prev => ({ ...prev, ...resolvedBatch }));
          }
        }
      } finally {
        if (!cancelled) setIsGeocoding(false);
      }
    };

    void runAsyncGeocode();
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    currentCargo?.id,
    recommendationResult.originCoords,
    recommendationResult.destCoords,
    recommendationResult.unresolvedCities.length,
  ]);

  const allItems = recommendationResult.items;

  // Contadores rápidos para os KPIs e chips
  const summaryStats = useMemo(() => {
    return {
      total: allItems.length,
      highProb: allItems.filter(i => i.acceptanceScore >= 70).length,
      homeOrigin: allItems.filter(i => i.matchesHomeOrigin).length,
      homeDest: allItems.filter(i => i.matchesHomeDest).length,
      homeAny: allItems.filter(i => i.matchesHomeOrigin || i.matchesHomeDest).length,
      similarRoute: allItems.filter(i => i.matchesSimilarRoute).length,
      vehicleOk: allItems.filter(i => i.vehicleMatch === 'full' || i.vehicleMatch === 'partial').length,
      available: allItems.filter(i => i.isAvailableNow).length,
      grEnabled: allItems.filter(i => i.isGrEnabled).length,
    };
  }, [allItems]);

  // Aplica filtros e ordenação
  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();

    const filtered = allItems.filter(item => {
      if (minScore > 0 && item.acceptanceScore < minScore) return false;
      if (onlyWithWhatsApp && !item.hasValidPhone) return false;

      if (matchFilter === 'home_origin' && !item.matchesHomeOrigin) return false;
      if (matchFilter === 'home_dest' && !item.matchesHomeDest) return false;
      if (matchFilter === 'similar_route' && !item.matchesSimilarRoute) return false;
      if (matchFilter === 'vehicle_ok' && item.vehicleMatch !== 'full' && item.vehicleMatch !== 'partial') {
        return false;
      }
      if (matchFilter === 'available' && !item.isAvailableNow) return false;
      if (matchFilter === 'gr_enabled' && !item.isGrEnabled) return false;

      if (q) {
        const hay = [
          item.driver.name,
          item.driver.cpf,
          item.driver.phone,
          item.homeCityLabel,
          item.vehiclePlate,
          item.vehicleSetType,
          item.sampleSimilarRoute,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'origin_km') {
        const dA = a.homeDistanceToOriginKm ?? a.closestRouteOriginKm ?? 9999;
        const dB = b.homeDistanceToOriginKm ?? b.closestRouteOriginKm ?? 9999;
        return dA - dB || b.acceptanceScore - a.acceptanceScore;
      }
      if (sortBy === 'dest_km') {
        const dA = a.homeDistanceToDestKm ?? a.closestRouteDestKm ?? 9999;
        const dB = b.homeDistanceToDestKm ?? b.closestRouteDestKm ?? 9999;
        return dA - dB || b.acceptanceScore - a.acceptanceScore;
      }
      if (sortBy === 'similar_trips') {
        const tA = a.similarFullRouteCount * 10 + a.similarOriginTripCount + a.similarDestTripCount;
        const tB = b.similarFullRouteCount * 10 + b.similarOriginTripCount + b.similarDestTripCount;
        return tB - tA || b.acceptanceScore - a.acceptanceScore;
      }
      if (sortBy === 'loyalty') {
        return b.finalizedTrips - a.finalizedTrips || b.acceptanceScore - a.acceptanceScore;
      }
      return b.acceptanceScore - a.acceptanceScore;
    });

    return sorted;
  }, [allItems, searchTerm, matchFilter, minScore, sortBy, onlyWithWhatsApp]);

  const eligibleShippers = useMemo(() => {
    const map = new Map<string, User>();
    for (const u of users) {
      if (
        u.active !== false &&
        u.profile !== UserProfile.Motorista &&
        u.profile !== UserProfile.Cliente &&
        !isDemoUser(u)
      ) {
        map.set(u.id, u);
      }
    }
    if (
      currentUser &&
      currentUser.profile !== UserProfile.Motorista &&
      currentUser.profile !== UserProfile.Cliente &&
      !map.has(currentUser.id)
    ) {
      map.set(currentUser.id, currentUser);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [users, currentUser]);

  const filteredShippers = useMemo(() => {
    const q = shipperSearch.trim().toLowerCase();
    if (!q) return eligibleShippers;
    return eligibleShippers.filter(u =>
      [u.name, u.profile, u.phone, customShipperPhones[u.id]].filter(Boolean).join(' ').toLowerCase().includes(q)
    );
  }, [eligibleShippers, shipperSearch, customShipperPhones]);

  const selectedShipperContacts: BroadcastShipperContact[] = useMemo(() => {
    return selectedShipperIds
      .map(id => eligibleShippers.find(u => u.id === id))
      .filter((u): u is User => Boolean(u))
      .map(u => ({
        id: u.id,
        name: u.name,
        phone: (customShipperPhones[u.id] ?? u.phone ?? '').trim(),
      }));
  }, [selectedShipperIds, eligibleShippers, customShipperPhones]);

  const handleToggleShipper = (userId: string) => {
    setSelectedShipperIds(prev =>
      prev.includes(userId) ? prev.filter(id => id !== userId) : [...prev, userId]
    );
  };

  const handleUpdateShipperPhone = (userId: string, phoneVal: string) => {
    setCustomShipperPhones(prev => {
      const next = { ...prev, [userId]: phoneVal };
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(SHIPPER_PHONES_STORAGE_KEY, JSON.stringify(next));
        }
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const selectedItems = useMemo(
    () => allItems.filter(i => selectedDriverIds.has(i.driver.id) && i.hasValidPhone),
    [allItems, selectedDriverIds]
  );

  const previewTargetDriver = selectedItems[0] || filteredItems[0];
  const previewMessage = useMemo(() => {
    return personalizeBroadcastMessageForDriver(
      messageTemplate,
      previewTargetDriver?.driver.name || 'Motorista',
      true,
      selectedShipperContacts
    );
  }, [messageTemplate, previewTargetDriver?.driver.name, selectedShipperContacts]);

  if (!isOpen || !currentCargo) return null;

  const productLabel = products.find(p => p.id === currentCargo.productId)?.name || 'Carga';

  const handleToggleSelect = (driverId: string) => {
    setSelectedDriverIds(prev => {
      const next = new Set(prev);
      if (next.has(driverId)) next.delete(driverId);
      else next.add(driverId);
      return next;
    });
  };

  const handleSelectTopN = (n: number) => {
    const eligible = filteredItems.filter(i => i.hasValidPhone).slice(0, n);
    setSelectedDriverIds(new Set(eligible.map(i => i.driver.id)));
  };

  const handleSelectHighProb = () => {
    const eligible = filteredItems.filter(i => i.hasValidPhone && i.acceptanceScore >= 70);
    setSelectedDriverIds(new Set(eligible.map(i => i.driver.id)));
  };

  const handleSelectAllFiltered = () => {
    const eligible = filteredItems.filter(i => i.hasValidPhone);
    setSelectedDriverIds(new Set(eligible.map(i => i.driver.id)));
  };

  const handleChangePreset = (nextPreset: BroadcastPresetId) => {
    setPreset(nextPreset);
    setMessageTemplate(buildCargoBroadcastMessage(currentCargo, products, nextPreset));
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(previewMessage);
      setCopiedText(true);
      showToast('Mensagem de divulgação copiada com link do App Transcunha!', 'success');
      window.setTimeout(() => setCopiedText(false), 2500);
    } catch {
      showToast('Não foi possível copiar o texto.', 'error');
    }
  };

  const formatManualWhatsAppUrl = (phone: string, driverName: string) => {
    const cleanPhone = (phone || '').replace(/\D/g, '');
    if (!cleanPhone) return '#';
    const fullNumber = cleanPhone.startsWith('55') && cleanPhone.length > 11 ? cleanPhone : `55${cleanPhone}`;
    const text = personalizeBroadcastMessageForDriver(
      messageTemplate,
      driverName,
      true,
      selectedShipperContacts
    );
    return `https://wa.me/${fullNumber}?text=${encodeURIComponent(text)}`;
  };

  const handleRefreshWhatsAppStatus = async () => {
    setWaStatus(prev => ({ ...prev, checking: true }));
    try {
      const [inst, gw] = await Promise.all([
        getWhatsAppInstance().catch(() => null),
        checkGatewayConnectionStatus().catch(() => null),
      ]);
      setWaStatus({
        checking: false,
        connected: Boolean(gw?.connected || inst?.status === 'connected'),
        phone: gw?.phoneNumber || inst?.phone_number || undefined,
        instanceName: inst?.name || undefined,
      });
    } catch {
      setWaStatus({ checking: false, connected: false });
    }
  };

  const handleRunSmartDispatch = async () => {
    if (isDispatching) return;
    if (!messageTemplate.trim()) {
      showToast('Digite ou selecione uma mensagem antes de disparar.', 'warning');
      return;
    }

    const targets = selectedItems.filter(item => {
      if (!skipAlreadySentToday) return true;
      return dispatchMap[item.driver.id]?.state !== 'sent';
    });

    if (targets.length === 0) {
      showToast('Nenhum motorista pendente selecionado para envio.', 'warning');
      return;
    }

    setIsDispatching(true);
    cancelDispatchRef.current = false;
    setDispatchProgress({
      current: 0,
      total: targets.length,
      sent: 0,
      failed: 0,
      currentDriverName: targets[0].driver.name,
    });

    const todayKey = new Date().toISOString().slice(0, 10);
    let sentCount = 0;
    let failedCount = 0;

    for (let i = 0; i < targets.length; i++) {
      if (cancelDispatchRef.current) break;

      const item = targets[i];
      setDispatchProgress({
        current: i + 1,
        total: targets.length,
        sent: sentCount,
        failed: failedCount,
        currentDriverName: item.driver.name,
      });

      setDispatchMap(prev => ({
        ...prev,
        [item.driver.id]: { state: 'sending' },
      }));

      try {
        const renderedBody = personalizeBroadcastMessageForDriver(
          messageTemplate,
          item.driver.name,
          true,
          selectedShipperContacts
        );

        const queueItem = await enqueueAndDispatchMessage({
          phone: item.driver.phone,
          recipientName: item.driver.name,
          renderedBody,
          driverId: item.driver.id,
          idempotencyKey: skipAlreadySentToday
            ? `cargo_broadcast_${currentCargo.id}_${item.driver.id}_${todayKey}`
            : undefined,
          metadata: {
            source: 'recommended_drivers_smart_dispatcher',
            cargoId: currentCargo.id,
            cargoSequenceId: currentCargo.sequenceId,
            origin: currentCargo.origin,
            destination: currentCargo.destination,
            acceptanceScore: item.acceptanceScore,
            driverName: item.driver.name,
          },
        });

        if (queueItem.status === 'sent' || queueItem.status === 'delivered' || queueItem.status === 'read') {
          sentCount++;
          setDispatchMap(prev => ({
            ...prev,
            [item.driver.id]: { state: 'sent', sentAt: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) },
          }));
        } else {
          failedCount++;
          setDispatchMap(prev => ({
            ...prev,
            [item.driver.id]: {
              state: 'failed',
              error: queueItem.error_message || 'Falha no gateway WhatsApp',
            },
          }));
        }
      } catch (err: any) {
        failedCount++;
        setDispatchMap(prev => ({
          ...prev,
          [item.driver.id]: {
            state: 'failed',
            error: err?.message || 'Erro ao enviar mensagem',
          },
        }));
      }

      setDispatchProgress({
        current: i + 1,
        total: targets.length,
        sent: sentCount,
        failed: failedCount,
        currentDriverName: item.driver.name,
      });

      // Cadência inteligente anti-bloqueio com jitter aleatório (0.5s a 1.5s)
      if (i < targets.length - 1 && !cancelDispatchRef.current) {
        const jitterMs = 500 + Math.floor(Math.random() * 1000);
        const totalWaitMs = Math.max(1500, delaySeconds * 1000 + jitterMs);
        await new Promise<void>(resolve => {
          const started = Date.now();
          const tick = () => {
            if (cancelDispatchRef.current || Date.now() - started >= totalWaitMs) {
              resolve();
              return;
            }
            window.setTimeout(tick, 250);
          };
          tick();
        });
      }
    }

    setIsDispatching(false);

    if (cancelDispatchRef.current) {
      showToast(`Disparo pausado: ${sentCount} enviada(s), ${failedCount} falha(s).`, 'warning');
    } else if (failedCount === 0) {
      showToast(`Disparo concluído! ${sentCount} motorista(s) notificado(s) via WhatsApp.`, 'success');
    } else {
      showToast(`Disparo finalizado: ${sentCount} enviada(s) e ${failedCount} falha(s).`, 'warning');
    }
  };

  const modalContent = (
    <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-1.5 sm:p-2.5 z-[90]">
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700/80 w-full max-w-[1720px] h-[96vh] max-h-[96vh] flex flex-col overflow-hidden">
        {/* Header Executivo Compacto para Máximo Espaço Vertical */}
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/80 bg-gradient-to-r from-slate-900 via-[#102246] to-[#0B66E4] text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
                <Sparkles className="w-3 h-3" />
                Radar Inteligente
              </span>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                Motoristas Indicados · Carga #{currentCargo.sequenceId || currentCargo.id.slice(0, 8)}
              </h2>
              {isGeocoding && (
                <span className="inline-flex items-center gap-1 text-[11px] text-sky-200 font-medium">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Refinando coordenadas...
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-200">
              <span className="inline-flex items-center gap-1 font-semibold">
                <MapPin className="w-3.5 h-3.5 text-sky-300" />
                {currentCargo.origin} <span className="text-sky-300">→</span> {currentCargo.destination}
              </span>
              <span className="text-white/40 hidden sm:inline">•</span>
              <span className="text-sky-100 font-medium">{productLabel}</span>
              <span className="text-white/40 hidden md:inline">•</span>
              <span className="text-[11px] text-slate-300 hidden md:inline">
                Endereço ≤ {DEFAULT_HOME_RADIUS_KM} km (origem/destino) · Rotas semelhantes ≤ {DEFAULT_ROUTE_RADIUS_KM} km
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Alternador mobile entre lista e disparador */}
            <div className="flex lg:hidden bg-white/10 rounded-lg p-0.5 border border-white/15">
              <button
                type="button"
                onClick={() => setMobileView('list')}
                className={`px-2.5 py-1 text-xs font-bold rounded-md ${
                  mobileView === 'list' ? 'bg-white text-slate-900' : 'text-white/80'
                }`}
              >
                Indicados ({filteredItems.length})
              </button>
              <button
                type="button"
                onClick={() => setMobileView('dispatcher')}
                className={`px-2.5 py-1 text-xs font-bold rounded-md ${
                  mobileView === 'dispatcher' ? 'bg-emerald-500 text-white' : 'text-white/80'
                }`}
              >
                Disparador ({selectedItems.length})
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 hover:bg-white/15 rounded-full transition-colors cursor-pointer"
              title="Fechar"
            >
              <X className="w-5 h-5 text-white" />
            </button>
          </div>
        </div>

        {/* Faixa de KPIs Rápidos */}
        <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div className="bg-white dark:bg-slate-800/90 rounded-lg px-3 py-1.5 border border-slate-200/80 dark:border-slate-700/70">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Indicados</div>
            <div className="text-base font-black text-slate-900 dark:text-white leading-tight">
              {summaryStats.total}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-800/90 rounded-lg px-3 py-1.5 border border-emerald-200/80 dark:border-emerald-800/50">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Alta Prob. (≥70%)
            </div>
            <div className="text-base font-black text-emerald-700 dark:text-emerald-300 leading-tight">
              {summaryStats.highProb}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-800/90 rounded-lg px-3 py-1.5 border border-blue-200/80 dark:border-blue-800/50">
            <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              Moram ≤120km
            </div>
            <div className="text-base font-black text-blue-700 dark:text-blue-300 leading-tight">
              {summaryStats.homeAny}{' '}
              <span className="text-[10px] font-semibold text-slate-400">
                ({summaryStats.homeOrigin} orig · {summaryStats.homeDest} dest)
              </span>
            </div>
          </div>
          <div className="bg-white dark:bg-slate-800/90 rounded-lg px-3 py-1.5 border border-indigo-200/80 dark:border-indigo-800/50">
            <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              Rotas ≤100km
            </div>
            <div className="text-base font-black text-indigo-700 dark:text-indigo-300 leading-tight">
              {summaryStats.similarRoute}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1 bg-[#0B66E4]/10 dark:bg-[#0B66E4]/20 rounded-lg px-3 py-1.5 border border-[#0B66E4]/30">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#0B66E4] dark:text-sky-300">
              Selecionados
            </div>
            <div className="text-base font-black text-[#0B66E4] dark:text-sky-200 leading-tight">
              {selectedItems.length}{' '}
              <span className="text-[10px] font-semibold opacity-80">p/ disparo</span>
            </div>
          </div>
        </div>

        {/* Corpo Principal Split-View (Esquerda: Ranking & Filtros | Direita: Disparador Inteligente) */}
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
          {/* COLUNA ESQUERDA: FILTROS + RANKING DE MOTORISTAS */}
          <div
            className={`flex-1 flex flex-col overflow-hidden border-r border-slate-200 dark:border-slate-800 ${
              mobileView === 'dispatcher' ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {/* Barra de Filtros Inteligentes */}
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    placeholder="Buscar motorista, cidade, placa, CPF..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-[#0B66E4] outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={minScore}
                    onChange={e => setMinScore(Number(e.target.value))}
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold"
                    title="Probabilidade mínima"
                  >
                    <option value={0}>Prob: Todas</option>
                    <option value={75}>Prob: ≥ 75% (Muito Alta)</option>
                    <option value={55}>Prob: ≥ 55% (Alta+)</option>
                    <option value={35}>Prob: ≥ 35% (Média+)</option>
                  </select>

                  <select
                    value={sortBy}
                    onChange={e => setSortBy(e.target.value as SortByKey)}
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold"
                    title="Ordenar ranking"
                  >
                    <option value="score">Ordenar: Probabilidade</option>
                    <option value="origin_km">Ordenar: Mais perto Origem</option>
                    <option value="dest_km">Ordenar: Mais perto Destino</option>
                    <option value="similar_trips">Ordenar: Rotas Semelhantes</option>
                    <option value="loyalty">Ordenar: Viagens Finalizadas</option>
                  </select>
                </div>
              </div>

              {/* Chips de Filtros Inteligentes */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `Todos (${summaryStats.total})` },
                    { id: 'home_origin', label: `Mora ≤120km Origem (${summaryStats.homeOrigin})` },
                    { id: 'home_dest', label: `Mora ≤120km Destino (${summaryStats.homeDest})` },
                    { id: 'similar_route', label: `Rota ≤100km (${summaryStats.similarRoute})` },
                    { id: 'vehicle_ok', label: `Conjunto Compatível (${summaryStats.vehicleOk})` },
                    { id: 'available', label: `Livres Agora (${summaryStats.available})` },
                    { id: 'gr_enabled', label: `GR Habilitada (${summaryStats.grEnabled})` },
                  ] as Array<{ id: MatchFilterKey; label: string }>
                ).map(chip => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setMatchFilter(chip.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                      matchFilter === chip.id
                        ? 'bg-[#0B66E4] text-white border-[#0B66E4] shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              {/* Ações Rápidas de Seleção para Disparo */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-slate-400 uppercase tracking-wider text-[10px]">
                    Seleção rápida:
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectTopN(10)}
                    className="px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/30 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 font-bold cursor-pointer"
                  >
                    Top 10
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectHighProb}
                    className="px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-bold cursor-pointer"
                  >
                    Alta Prob. (≥70%)
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                  >
                    Todos Filtrados ({filteredItems.filter(i => i.hasValidPhone).length})
                  </button>
                  {selectedDriverIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDriverIds(new Set())}
                      className="px-2 py-0.5 rounded text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-bold cursor-pointer"
                    >
                      Limpar
                    </button>
                  )}
                </div>

                <label className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyWithWhatsApp}
                    onChange={e => setOnlyWithWhatsApp(e.target.checked)}
                    className="rounded border-slate-300 text-[#0B66E4] focus:ring-[#0B66E4]"
                  />
                  <span>Somente com telefone válido</span>
                </label>
              </div>
            </div>

            {/* Lista Ranqueada de Motoristas */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-slate-50/70 dark:bg-[#0b1220]">
              {!recommendationResult.originCoords && !recommendationResult.destCoords ? (
                <div className="text-center py-12 bg-white dark:bg-slate-800/80 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-6">
                  <MapPin className="w-8 h-8 text-amber-500 mx-auto mb-2" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Localizando coordenadas de {currentCargo.origin} → {currentCargo.destination}...
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Se a cidade não estiver no cache local, estamos buscando a geolocalização automaticamente.
                  </p>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="text-center py-12 bg-white dark:bg-slate-800/80 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-6">
                  <Filter className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Nenhum motorista encontrado com os filtros atuais.
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Critérios ativos: endereço em até {DEFAULT_HOME_RADIUS_KM} km ou rotas semelhantes em até {DEFAULT_ROUTE_RADIUS_KM} km da origem/destino.
                  </p>
                  {(matchFilter !== 'all' || minScore > 0 || searchTerm) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMatchFilter('all');
                        setMinScore(0);
                        setSearchTerm('');
                      }}
                      className="mt-3 px-3 py-1.5 rounded-lg bg-[#0B66E4] text-white text-xs font-bold cursor-pointer"
                    >
                      Limpar Filtros
                    </button>
                  )}
                </div>
              ) : (
                filteredItems.map((item, idx) => {
                  const prob = PROBABILITY_STYLES[item.probabilityTier];
                  const isSelected = selectedDriverIds.has(item.driver.id);
                  const dStatus = dispatchMap[item.driver.id];
                  const isExpanded = expandedScoreDriverId === item.driver.id;

                  return (
                    <div
                      key={item.driver.id}
                      className={`rounded-xl border transition-all bg-white dark:bg-slate-800/90 ${
                        isSelected
                          ? 'border-[#0B66E4] ring-1 ring-[#0B66E4]/30 shadow-sm'
                          : 'border-slate-200/90 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="p-3 flex items-start gap-3">
                        {/* Checkbox + Posição */}
                        <div className="flex flex-col items-center gap-1.5 pt-0.5 shrink-0">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={!item.hasValidPhone || isDispatching}
                            onChange={() => handleToggleSelect(item.driver.id)}
                            title={
                              item.hasValidPhone
                                ? 'Selecionar para disparo em lote'
                                : 'Motorista sem telefone válido cadastrado'
                            }
                            className="w-4 h-4 rounded border-slate-300 text-[#0B66E4] focus:ring-[#0B66E4] disabled:opacity-40"
                          />
                          <span className="text-[10px] font-mono font-bold text-slate-400">
                            #{idx + 1}
                          </span>
                        </div>

                        {/* Indicador de Probabilidade de Aceite */}
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedScoreDriverId(isExpanded ? null : item.driver.id)
                          }
                          title="Clique para ver o detalhamento do score de probabilidade"
                          className={`w-16 shrink-0 rounded-xl border px-1.5 py-2 text-center transition-all cursor-pointer ${prob.badge}`}
                        >
                          <div className="text-base font-black tabular-nums leading-none">
                            {item.acceptanceScore}%
                          </div>
                          <div className="mt-1 text-[9px] font-extrabold uppercase tracking-wider leading-none">
                            {prob.label}
                          </div>
                          <div className="mt-1.5 h-1 w-full bg-black/10 dark:bg-white/10 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${prob.bar}`}
                              style={{ width: `${item.acceptanceScore}%` }}
                            />
                          </div>
                        </button>

                        {/* Dados Principais do Motorista */}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                              {item.driver.name}
                            </h3>
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                              {item.driver.classification}
                            </span>
                            {item.isAvailableNow ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Livre
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                Em viagem
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono">{item.driver.cpf || 'CPF n/i'}</span>
                            {item.homeCityLabel && (
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300">
                                <Home className="w-3 h-3 text-blue-500" />
                                {item.homeCityLabel}
                              </span>
                            )}
                            {(item.vehiclePlate || item.vehicleSetType) && (
                              <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300">
                                <Truck className="w-3 h-3" />
                                {[item.vehiclePlate, item.vehicleSetType, item.vehicleBodyType]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            )}
                            {item.finalizedTrips > 0 && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                                <Route className="w-3 h-3" />
                                {item.finalizedTrips} viagem(ns) finalizada(s)
                              </span>
                            )}
                          </div>

                          {/* Badges de Inteligência */}
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {item.highlightBadges.map((b, bi) => (
                              <span
                                key={bi}
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                                  TONE_CLASSES[b.tone] || TONE_CLASSES.slate
                                }`}
                              >
                                {b.text}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Ações Rápidas por Motorista */}
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedDriverForHistory(item)}
                              className="p-2 bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-700 dark:bg-slate-700/80 dark:text-slate-300 dark:hover:bg-blue-900/40 dark:hover:text-blue-300 rounded-lg transition-colors cursor-pointer"
                              title="Ver histórico de embarques"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>

                            {item.hasValidPhone ? (
                              <a
                                href={formatManualWhatsAppUrl(item.driver.phone, item.driver.name)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors text-xs font-bold shadow-xs"
                                title="Abrir conversa individual no WhatsApp já com a divulgação preenchida"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline font-mono">{item.driver.phone}</span>
                                <ExternalLink className="w-3 h-3 opacity-80" />
                              </a>
                            ) : (
                              <span className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-[10.5px] font-semibold text-slate-400">
                                Sem telefone
                              </span>
                            )}
                          </div>

                          {/* Status de Disparo Individual */}
                          {dStatus && dStatus.state !== 'idle' && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                dStatus.state === 'sent'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                  : dStatus.state === 'sending'
                                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
                                  : 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
                              }`}
                              title={dStatus.error}
                            >
                              {dStatus.state === 'sending' && <Loader2 className="w-3 h-3 animate-spin" />}
                              {dStatus.state === 'sent' && <CheckCircle2 className="w-3 h-3" />}
                              {dStatus.state === 'failed' && <AlertTriangle className="w-3 h-3" />}
                              {dStatus.state === 'sent'
                                ? `Enviado ${dStatus.sentAt || ''}`
                                : dStatus.state === 'sending'
                                ? 'Enviando...'
                                : 'Falha no envio'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Detalhamento expansível do Score de Probabilidade */}
                      {isExpanded && (
                        <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-slate-700/70 bg-slate-50/80 dark:bg-slate-900/50 rounded-b-xl">
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Composição da Probabilidade de Aceite ({item.acceptanceScore}/100 pts)
                            </span>
                            {item.sampleSimilarRoute && (
                              <span className="text-[10.5px] text-indigo-600 dark:text-indigo-300 font-semibold">
                                Ex. rota feita: {item.sampleSimilarRoute}
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {item.scoreBreakdown.map(f => (
                              <div
                                key={f.key}
                                className="bg-white dark:bg-slate-800 rounded-lg px-2.5 py-1.5 border border-slate-200/70 dark:border-slate-700/70"
                              >
                                <div className="flex items-center justify-between text-[10px] font-bold text-slate-600 dark:text-slate-300">
                                  <span className="truncate">{f.label}</span>
                                  <span className="font-mono text-[#0B66E4] dark:text-sky-400">
                                    {f.points}/{f.maxPoints}
                                  </span>
                                </div>
                                <div className="mt-1 h-1 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#0B66E4] dark:bg-sky-400 rounded-full"
                                    style={{ width: `${Math.round((f.points / f.maxPoints) * 100)}%` }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* COLUNA DIREITA: DISPARADOR DE MENSAGEM INTELIGENTE */}
          <div
            className={`w-full lg:w-[440px] xl:w-[490px] shrink-0 flex flex-col bg-white dark:bg-slate-900 overflow-y-auto ${
              mobileView === 'list' ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div className="p-3.5 space-y-3 flex-1 flex flex-col">
              {/* Cabeçalho + Status do WhatsApp Conectado */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <Send className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
                      Disparador Inteligente
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Envio personalizado pelo WhatsApp do sistema
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRefreshWhatsAppStatus}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  title="Atualizar status da conexão WhatsApp"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${waStatus.checking ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Banner Status WhatsApp */}
              <div
                className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  waStatus.checking
                    ? 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-500'
                    : waStatus.connected
                    ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Radio className={`w-3.5 h-3.5 shrink-0 ${waStatus.connected ? 'text-emerald-500 animate-pulse' : ''}`} />
                  <span className="font-bold truncate">
                    {waStatus.checking
                      ? 'Verificando WhatsApp conectado...'
                      : waStatus.connected
                      ? `WhatsApp Conectado${waStatus.phone ? ` (${waStatus.phone})` : ''}`
                      : 'WhatsApp desconectado — conecte no Mensageiro ou use envio individual'}
                  </span>
                </div>
              </div>

              {/* Seletor de Operadores / Embarcadores na Divulgação */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/50 overflow-hidden">
                <button
                  type="button"
                  disabled={isDispatching}
                  onClick={() => setIsShipperPickerOpen(prev => !prev)}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <UserPlus className="w-3.5 h-3.5 text-[#0B66E4] dark:text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Embarcadores na Divulgação
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {selectedShipperContacts.length > 0
                          ? `${selectedShipperContacts.length} operador(es) selecionado(s) com contato`
                          : 'Clique para incluir nome e WhatsApp de operadores'}
                      </div>
                    </div>
                  </div>
                  {isShipperPickerOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                </button>

                {/* Chips dos operadores selecionados (com edição rápida de telefone se faltar) */}
                {selectedShipperContacts.length > 0 && (
                  <div className="px-2.5 pb-2 space-y-1.5">
                    {selectedShipperContacts.map(sc => {
                      const shortName = formatShipperDisplayName(
                        sc.name,
                        selectedShipperContacts.map(x => x.name)
                      );
                      const hasValid = sc.phone.replace(/\D/g, '').length >= 8;
                      return (
                        <div
                          key={sc.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-[11px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <span className="shrink-0">📲</span>
                            <span className="font-bold text-slate-900 dark:text-white truncate">
                              {shortName}
                            </span>
                            <span className="text-slate-400">-</span>
                            <input
                              type="text"
                              value={sc.phone}
                              disabled={isDispatching}
                              onChange={e => handleUpdateShipperPhone(sc.id, e.target.value)}
                              placeholder="DDD + número"
                              data-no-uppercase="true"
                              className={`normal-case font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded border w-32 outline-none ${
                                hasValid
                                  ? 'border-transparent bg-slate-100 dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 focus:border-[#0B66E4]'
                                  : 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                              }`}
                            />
                          </div>
                          <button
                            type="button"
                            disabled={isDispatching}
                            onClick={() => handleToggleShipper(sc.id)}
                            className="p-0.5 text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                            title="Remover embarcador da divulgação"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Lista expansível de operadores disponíveis */}
                {isShipperPickerOpen && (
                  <div className="border-t border-slate-200 dark:border-slate-700 p-2 bg-white dark:bg-slate-900/90 space-y-1.5">
                    <div className="relative">
                      <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={shipperSearch}
                        onChange={e => setShipperSearch(e.target.value)}
                        placeholder="Buscar operador ou embarcador..."
                        className="w-full pl-7 pr-2.5 py-1 text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-[#0B66E4]"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                      {filteredShippers.length === 0 ? (
                        <div className="text-[11px] text-slate-400 text-center py-2">
                          Nenhum operador encontrado.
                        </div>
                      ) : (
                        filteredShippers.map(op => {
                          const checked = selectedShipperIds.includes(op.id);
                          const opPhone = customShipperPhones[op.id] ?? op.phone ?? '';
                          const displayPhone = formatShipperPhoneForBroadcast(opPhone);
                          return (
                            <label
                              key={op.id}
                              className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[11px] cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-[#0B66E4]/10 dark:bg-[#0B66E4]/20 text-slate-900 dark:text-white'
                                  : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleShipper(op.id)}
                                  className="rounded border-slate-300 text-[#0B66E4] focus:ring-[#0B66E4]"
                                />
                                <div className="min-w-0">
                                  <div className="font-bold truncate leading-tight">{op.name}</div>
                                  <div className="text-[9.5px] text-slate-400 truncate leading-tight">
                                    {op.profile}
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`font-mono text-[10.5px] shrink-0 ${
                                  displayPhone
                                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                    : 'text-amber-500 italic font-sans'
                                }`}
                              >
                                {displayPhone || 'informar tel.'}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Presets de Abordagem Inteligente */}
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1.5">
                  Modelo de Divulgação
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'direta_personalizada', label: 'Oferta Direta' },
                      { id: 'frete_retorno', label: 'Frete Retorno' },
                      { id: 'padrao_transcunha', label: 'Padrão Lista' },
                    ] as Array<{ id: BroadcastPresetId; label: string }>
                  ).map(p => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isDispatching}
                      onClick={() => handleChangePreset(p.id)}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        preset === p.id
                          ? 'bg-[#0B66E4] text-white border-[#0B66E4]'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Editor da Mensagem */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    Mensagem (use <code className="normal-case text-[#0B66E4] dark:text-sky-400">{'{nome}'}</code> p/ personalizar)
                  </label>
                  <button
                    type="button"
                    onClick={handleCopyMessage}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B66E4] dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    {copiedText ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedText ? 'Copiado!' : 'Copiar'}
                  </button>
                </div>
                <textarea
                  value={messageTemplate}
                  onChange={e => setMessageTemplate(e.target.value)}
                  disabled={isDispatching}
                  rows={8}
                  data-no-uppercase="true"
                  className="normal-case w-full p-2.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-[#0B66E4] outline-none resize-y leading-relaxed"
                />
                <p className="mt-1 text-[10px] text-slate-400">
                  O link de divulgação do Aplicativo Transcunha é adicionado automaticamente ao final de cada envio.
                </p>
              </div>

              {/* Prévia Real (Bolha WhatsApp) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowPreview(prev => !prev)}
                  className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  <span>
                    Prévia p/ {previewTargetDriver?.driver.name.split(' ')[0] || 'Motorista'}
                  </span>
                  {showPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showPreview && (
                  <div className="p-2.5 bg-[#e5ddd5] dark:bg-[#0b141a] max-h-52 overflow-y-auto">
                    <div className="bg-[#dcf8c6] dark:bg-[#005c4b] text-slate-900 dark:text-slate-100 rounded-lg px-3 py-2 text-[11px] whitespace-pre-wrap leading-relaxed shadow-xs">
                      {previewMessage}
                    </div>
                  </div>
                )}
              </div>

              {/* Configurações Anti-Bloqueio */}
              <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl p-3 border border-slate-200/80 dark:border-slate-700/70 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    Intervalo anti-bloqueio
                  </span>
                  <select
                    value={delaySeconds}
                    disabled={isDispatching}
                    onChange={e => setDelaySeconds(Number(e.target.value))}
                    className="text-xs px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold"
                  >
                    <option value={3}>3 seg (rápido)</option>
                    <option value={5}>5 seg (recomendado)</option>
                    <option value={8}>8 seg (seguro)</option>
                    <option value={12}>12 seg (conservador)</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipAlreadySentToday}
                    disabled={isDispatching}
                    onChange={e => setSkipAlreadySentToday(e.target.checked)}
                    className="rounded border-slate-300 text-[#0B66E4] focus:ring-[#0B66E4]"
                  />
                  <span>Evitar envio duplicado para quem já recebeu esta carga hoje</span>
                </label>
              </div>

              {/* Barra de Progresso do Disparo */}
              {(isDispatching || dispatchProgress.total > 0) && (
                <div className="bg-blue-50 dark:bg-blue-950/30 rounded-xl p-3 border border-blue-200 dark:border-blue-800/60 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-blue-900 dark:text-blue-200">
                    <span>
                      {isDispatching
                        ? `Disparando ${dispatchProgress.current}/${dispatchProgress.total}...`
                        : `Lote finalizado (${dispatchProgress.current}/${dispatchProgress.total})`}
                    </span>
                    <span className="font-mono text-[11px]">
                      ✓ {dispatchProgress.sent} · ✗ {dispatchProgress.failed}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-blue-200/70 dark:bg-blue-900/60 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#0B66E4] to-emerald-500 transition-all duration-300"
                      style={{
                        width: `${
                          dispatchProgress.total > 0
                            ? Math.round((dispatchProgress.current / dispatchProgress.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  {isDispatching && dispatchProgress.currentDriverName && (
                    <div className="text-[10.5px] text-blue-700 dark:text-blue-300 truncate">
                      Atual: <strong>{dispatchProgress.currentDriverName}</strong>
                    </div>
                  )}
                </div>
              )}

              {/* Botão Principal de Disparo */}
              <div className="pt-1 mt-auto space-y-2">
                {isDispatching ? (
                  <button
                    type="button"
                    onClick={() => {
                      cancelDispatchRef.current = true;
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
                  >
                    <PauseCircle className="w-4 h-4" />
                    Parar Disparo em Andamento
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRunSmartDispatch}
                    disabled={selectedItems.length === 0}
                    className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-[#0B66E4] hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    {selectedItems.length > 0
                      ? `Disparar para ${selectedItems.length} Motorista(s)`
                      : 'Selecione Motoristas na Lista'}
                  </button>
                )}

                <div className="flex items-center justify-center gap-1.5 text-[10.5px] text-slate-400">
                  <Users className="w-3 h-3" />
                  <span>
                    {selectedItems.length} selecionado(s) de {filteredItems.length} exibido(s)
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ShipmentHistoryModal
        isOpen={!!selectedDriverForHistory}
        onClose={() => setSelectedDriverForHistory(null)}
        shipments={selectedDriverForHistory ? selectedDriverForHistory.matchedShipments : []}
        cargos={cargos}
        title={`Histórico de Embarques - ${selectedDriverForHistory?.driver.name}`}
      />
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};

export default RecommendedDriversModal;
