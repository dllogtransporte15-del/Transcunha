import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Cargo, CargoAutoEmailConfig, Client, Product, User, FreightLeg, DailyScheduleEntry, Branch, FreightOffer, ExpedidorRecebedor, Contract } from '../types';
import { CargoStatus, CargoType, UserProfile, VehicleSetType, VehicleBodyType, DailyScheduleType, FreightCalculationType, INTERNAL_PROFILES, createDefaultAllowedVehicleTypes, normalizeAllowedVehicleTypes } from '../types';
import { isDeveloperUser, isDemoUser, filterVisibleUsers } from '../auth';

const DEFAULT_CARGO_ALLOWED_PROFILES: UserProfile[] = INTERNAL_PROFILES.filter(p => p !== UserProfile.Desenvolvedor);
import { PlusIcon } from './icons/PlusIcon';
import { XIcon } from './icons/XIcon';
import { PaperclipIcon } from './icons/PaperclipIcon';
import { UserPlusIcon } from './icons/UserPlusIcon';
import { Users, Search, Sparkles, History, Zap, Check, Loader2, Globe2, MapPin, Building2, Edit2, Landmark, BadgePercent, CircleDollarSign, Calendar, FileText, ChevronLeft, ChevronRight, Mail, Send, Copy } from 'lucide-react';
import { isValidEmailAddress } from '../services/shipmentEmailAutomation';
import { BRAZILIAN_CITIES } from '../brazilianCities';
import { geocodeCity } from '../utils/geocoding';
import { resolveCoordsFromMapsLink } from '../utils/mapsCoordsExtractor';
import { useToast } from '../hooks/useToast';
import { autoFormatInput } from '../utils/formatters';
import { findRouteHistorySuggestion, RouteHistorySuggestion } from '../utils/routeHistorySuggester';
import { getExpedidoresRecebedores, saveExpedidorRecebedor } from '../utils/locationStorage';
import { getContracts } from '../utils/contractStorage';
import { QuickLocationModal } from './QuickLocationModal';
import { BILLING_BRANCH_LIST, evaluateOriginBillingBranch } from '../utils/billingBranch';

interface LoadFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (load: Cargo | Omit<Cargo, 'id' | 'history' | 'createdAt' | 'createdById'>) => void;
  loadToEdit: Cargo | null;
  loadToDuplicate?: Cargo | null;
  clients: Client[];
  products: Product[];
  currentUser: User;
  users: User[];
  loads: Cargo[];
  branches: Branch[];
  locations?: ExpedidorRecebedor[];
  contracts?: Contract[];
  initialStep?: number;
  offerToConvert?: FreightOffer | null;
}

const STEPS = ['Informações da Carga', 'Programação Diária', 'Valores e Regras'];

const CALENDAR_MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];
const CALENDAR_WEEKDAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const formatCalendarYMD = (year: number, monthIndex: number, day: number): string =>
  `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const createDefaultAutoEmailConfig = (): CargoAutoEmailConfig => ({
  enabled: false,
  onLoadingRelease: { enabled: false, recipients: [] },
  onFiscalRelease: { enabled: false, recipients: [] },
});

const cloneAutoEmailConfig = (cfg?: CargoAutoEmailConfig): CargoAutoEmailConfig => ({
  enabled: Boolean(cfg?.enabled),
  onLoadingRelease: {
    enabled: Boolean(cfg?.onLoadingRelease?.enabled),
    recipients: [...(cfg?.onLoadingRelease?.recipients || [])],
  },
  onFiscalRelease: {
    enabled: Boolean(cfg?.onFiscalRelease?.enabled),
    recipients: [...(cfg?.onFiscalRelease?.recipients || [])],
  },
});

const LoadFormModal: React.FC<LoadFormModalProps> = ({ 
  isOpen, 
  onClose, 
  onSave, 
  loadToEdit, 
  loadToDuplicate = null,
  clients, 
  products, 
  currentUser,
  users,
  loads,
  branches,
  locations,
  contracts,
  initialStep = 0,
  offerToConvert = null
}) => {
  const getInitialState = (): Omit<Cargo, 'id' | 'history' | 'createdAt' | 'createdById'> => {
    const newSequenceId = loads.length > 0 ? Math.max(...loads.map(c => c.sequenceId)) + 1 : 101;
    
    if (offerToConvert) {
      const companyVal = offerToConvert.counterOfferValue || offerToConvert.freightValuePerTon || 0;
      return {
        sequenceId: newSequenceId,
        clientId: offerToConvert.clientId,
        productId: offerToConvert.productId,
        origin: offerToConvert.origin,
        originLocation: offerToConvert.originLocation || '',
        originMapLink: offerToConvert.originLocation?.startsWith('http') ? offerToConvert.originLocation : '',
        originCoords: offerToConvert.originCoords,
        destination: offerToConvert.destination,
        destinationLocation: offerToConvert.destinationLocation || '',
        destinationMapLink: offerToConvert.destinationLocation?.startsWith('http') ? offerToConvert.destinationLocation : '',
        destinationCoords: offerToConvert.destinationCoords,
        totalVolume: offerToConvert.totalTonnage,
        scheduledVolume: 0,
        loadedVolume: 0,
        companyFreightValuePerTon: companyVal,
        companyFreightHasToll: false,
        driverFreightValuePerTon: 0,
        driverFreightHasToll: false,
        driverFreightPfHasToll: false,
        hasIcms: offerToConvert.hasIcms ?? false,
        icmsPercentage: offerToConvert.icmsPercentage ?? 0,
        freightCalculationType: FreightCalculationType.PerTon,
        icmsValue: 0,
        requiresScheduling: false,
        type: CargoType.Spot,
        status: CargoStatus.EmAndamento,
        loadingDeadline: '',
        allowedVehicleTypes: createDefaultAllowedVehicleTypes(),
        freightLegs: [
          { companyFreightValuePerTon: companyVal, companyFreightHasToll: false, driverFreightValuePerTon: 0, driverFreightHasToll: false, driverFreightValuePerTonPf: 0, driverFreightPfHasToll: false, disablePfFreight: false, hasIcms: offerToConvert.hasIcms ?? false, icmsPercentage: offerToConvert.icmsPercentage ?? 0, freightCalculationType: FreightCalculationType.PerTon, icmsValue: 0 },
          { companyFreightValuePerTon: 0, companyFreightHasToll: false, driverFreightValuePerTon: 0, driverFreightHasToll: false, driverFreightValuePerTonPf: 0, driverFreightPfHasToll: false, disablePfFreight: false, hasIcms: false, icmsPercentage: 0, freightCalculationType: FreightCalculationType.PerTon, icmsValue: 0 }
        ],
        dailySchedule: [],
        observations: offerToConvert.dailySchedule ? `Cadência sugerida pelo cliente: ${offerToConvert.dailySchedule}` : '',
        attachments: offerToConvert.attachments || [],
        salespersonCommissionPerTon: 0,
        branchId: currentUser.branchId,
        schedulingSystemUrl: '',
        schedulingUser: '',
        schedulingPassword: '',
        allowedProfiles: [...DEFAULT_CARGO_ALLOWED_PROFILES],
        tmsLoteNumber: '',
        clientCnpj: offerToConvert.clientCnpj || '',
        clientBranchId: offerToConvert.clientBranchId || '',
        isExport: offerToConvert.isExport !== undefined ? offerToConvert.isExport : undefined,
        orderNumber: (offerToConvert as any)?.orderNumber || '',
        packaging: (offerToConvert as any)?.packaging || 'Granel',
        financialCostEnabled: false,
        financialCostMonthlyRate: 0,
        financialCostDaysTerm: 30,
        financialCostBaseDays: 30,
        financialCostEffectiveRate: 0,
        financialCostPerTon: 0,
        financialCostTotal: 0,
        autoEmailConfig: createDefaultAutoEmailConfig()
      };
    }

    const firstClient = clients[0];
    return {
      sequenceId: newSequenceId,
      clientId: firstClient?.id || '',
      productId: products[0]?.id || '',
      origin: '',
      originLocation: '',
      originMapLink: '',
      originContractId: '',
      destination: '',
      destinationLocation: '',
      destinationMapLink: '',
      destinationContractId: '',
      totalVolume: 0,
      scheduledVolume: 0,
      loadedVolume: 0,
      companyFreightValuePerTon: 0,
      companyFreightHasToll: false,
      driverFreightValuePerTon: 0,
      driverFreightHasToll: false,
      driverFreightPfHasToll: false,
      hasIcms: false,
      icmsPercentage: 0,
      freightCalculationType: FreightCalculationType.PerTon,
      icmsValue: 0,
      requiresScheduling: false,
      type: CargoType.Spot,
      status: CargoStatus.EmAndamento,
      loadingDeadline: '',
      allowedVehicleTypes: createDefaultAllowedVehicleTypes(),
      freightLegs: [
        { companyFreightValuePerTon: 0, companyFreightHasToll: false, driverFreightValuePerTon: 0, driverFreightHasToll: false, driverFreightValuePerTonPf: 0, driverFreightPfHasToll: false, disablePfFreight: false, hasIcms: false, icmsPercentage: 0, freightCalculationType: FreightCalculationType.PerTon, icmsValue: 0 },
        { companyFreightValuePerTon: 0, companyFreightHasToll: false, driverFreightValuePerTon: 0, driverFreightHasToll: false, driverFreightValuePerTonPf: 0, driverFreightPfHasToll: false, disablePfFreight: false, hasIcms: false, icmsPercentage: 0, freightCalculationType: FreightCalculationType.PerTon, icmsValue: 0 }
      ],
      dailySchedule: [],
      observations: '',
      attachments: [],
      salespersonName: firstClient?.salespersonName || '',
      salespersonCommissionPerTon: firstClient?.salespersonCommissionPerTon || 0,
      branchId: currentUser.branchId,
      schedulingSystemUrl: '',
      schedulingUser: '',
      schedulingPassword: '',
      allowedProfiles: [...DEFAULT_CARGO_ALLOWED_PROFILES],
      tmsLoteNumber: '',
      clientCnpj: firstClient?.cnpj || '',
      clientBranchId: '',
      isExport: undefined,
      orderNumber: '',
      packaging: 'Granel',
      financialCostEnabled: false,
      financialCostMonthlyRate: 0,
      financialCostDaysTerm: firstClient?.paymentTerm || 30,
      financialCostBaseDays: 30,
      financialCostEffectiveRate: 0,
      financialCostPerTon: 0,
      financialCostTotal: 0,
      autoEmailConfig: createDefaultAutoEmailConfig()
    };
  };
  
  const [step, setStep] = useState(initialStep);
  const [load, setLoad] = useState<Omit<Cargo, 'id' | 'history' | 'createdAt' | 'createdById' | 'scheduledVolume' | 'loadedVolume'> & { createdById?: string }>(getInitialState());
  const [hasMultiLeg, setHasMultiLeg] = useState(false);
  const [showSalesperson, setShowSalesperson] = useState(false);
  const [showFinancialCost, setShowFinancialCost] = useState(false);
  
  const [selectedScheduleDates, setSelectedScheduleDates] = useState<string[]>([]);
  const [isScheduleCalendarOpen, setIsScheduleCalendarOpen] = useState(false);
  const [calendarViewDate, setCalendarViewDate] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [lastClickedScheduleDate, setLastClickedScheduleDate] = useState<string | null>(null);
  const scheduleCalendarRef = useRef<HTMLDivElement>(null);
  const [newScheduleType, setNewScheduleType] = useState<DailyScheduleType>(DailyScheduleType.Livre);
  const [newScheduleTonnage, setNewScheduleTonnage] = useState<number | undefined>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  // State for allowed vehicle types rules UI
  const [currentSetType, setCurrentSetType] = useState<VehicleSetType>(VehicleSetType.Truck);
  const [currentBodyTypes, setCurrentBodyTypes] = useState<VehicleBodyType[]>([]);
  const [userSearchTerm, setUserSearchTerm] = useState('');
  const [loadingEmailInput, setLoadingEmailInput] = useState('');
  const [fiscalEmailInput, setFiscalEmailInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { showToast } = useToast();

  // Sugestão de Valores por Histórico de Rotas (raio até 150km)
  const [routeSuggestion, setRouteSuggestion] = useState<RouteHistorySuggestion | null>(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [appliedSuggestion, setAppliedSuggestion] = useState(false);

  // Modal Rápido de Cadastro de Expedidor/Recebedor
  const [isQuickLocationModalOpen, setIsQuickLocationModalOpen] = useState(false);
  const [quickLocationTarget, setQuickLocationTarget] = useState<'origin' | 'destination'>('origin');
  const [quickLocationInitialName, setQuickLocationInitialName] = useState('');
  const [quickLocationInitialCity, setQuickLocationInitialCity] = useState('');
  const [quickLocationInitialMapLink, setQuickLocationInitialMapLink] = useState('');
  const [quickLocationExisting, setQuickLocationExisting] = useState<ExpedidorRecebedor | null>(null);

  const handleOpenQuickLocationModal = (target: 'origin' | 'destination') => {
    setQuickLocationTarget(target);
    const currentName = target === 'origin' ? (load.originLocation || '') : (load.destinationLocation || '');
    const currentCity = target === 'origin' ? (load.origin || '') : (load.destination || '');
    const currentMapLink = target === 'origin' ? (load.originMapLink || '') : (load.destinationMapLink || '');
    
    const existing = locationsList.find(l => l.name.trim().toLowerCase() === currentName.trim().toLowerCase()) || null;
    
    setQuickLocationInitialName(currentName);
    setQuickLocationInitialCity(currentCity);
    setQuickLocationInitialMapLink(currentMapLink);
    setQuickLocationExisting(existing);
    setIsQuickLocationModalOpen(true);
  };

  const handleQuickLocationSaved = (savedLoc: ExpedidorRecebedor) => {
    if (quickLocationTarget === 'origin') {
      setLoad(prev => ({
        ...prev,
        originLocation: savedLoc.name,
        originMapLink: savedLoc.mapLink || prev.originMapLink
      }));
    } else {
      setLoad(prev => ({
        ...prev,
        destinationLocation: savedLoc.name,
        destinationMapLink: savedLoc.mapLink || prev.destinationMapLink
      }));
    }
    showToast(`Local "${savedLoc.name}" salvo e aplicado com sucesso!`, 'success');
  };

  const commercialUsers = useMemo(() => {
    return filterVisibleUsers(users, currentUser).filter(
      u => u.profile === UserProfile.Comercial || u.profile === UserProfile.Admin || (isDeveloperUser(currentUser) && isDeveloperUser(u))
    );
  }, [users, currentUser]);

  const internalUsers = useMemo(() => {
    return users.filter(
      u => u.active !== false && u.profile !== UserProfile.Cliente && u.profile !== UserProfile.Motorista && !isDeveloperUser(u) && !isDemoUser(u)
    );
  }, [users]);

  const filteredInternalUsers = useMemo(() => {
    if (!userSearchTerm.trim()) return internalUsers;
    const term = userSearchTerm.toLowerCase();
    return internalUsers.filter(u =>
      u.name.toLowerCase().includes(term) ||
      u.profile.toLowerCase().includes(term) ||
      (u.email && u.email.toLowerCase().includes(term))
    );
  }, [internalUsers, userSearchTerm]);

  const toggleUserAccess = (userId: string) => {
    setLoad(prev => {
      const current = prev.allowedUserIds || [];
      if (current.includes(userId)) {
        return { ...prev, allowedUserIds: current.filter(id => id !== userId) };
      } else {
        return { ...prev, allowedUserIds: [...current, userId] };
      }
    });
  };

  const handleSelectAllUsers = () => {
    setLoad(prev => ({
      ...prev,
      allowedUserIds: internalUsers.map(u => u.id)
    }));
  };

  const handleDeselectAllUsers = () => {
    setLoad(prev => ({
      ...prev,
      allowedUserIds: []
    }));
  };

  const prevIsOpen = useRef(isOpen);

  useEffect(() => {
    if (isOpen && !prevIsOpen.current) {
        setStep(initialStep);
        setSelectedScheduleDates([]);
        setIsScheduleCalendarOpen(false);
        setLastClickedScheduleDate(null);
        setLoadingEmailInput('');
        setFiscalEmailInput('');

        const sourceLoad = loadToEdit || loadToDuplicate;
        const isDuplicating = !loadToEdit && Boolean(loadToDuplicate);
        const todayStr = new Date().toISOString().split('T')[0];

        const refSchedule = isDuplicating
            ? (sourceLoad?.dailySchedule || []).filter(ds => ds.date >= todayStr)
            : sourceLoad?.dailySchedule;

        if (refSchedule && refSchedule.length > 0) {
            const sortedDates = [...refSchedule].map(e => e.date).sort();
            const latest = sortedDates[sortedDates.length - 1];
            const parts = latest.split('-').map(Number);
            if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1])) {
                setCalendarViewDate({ year: parts[0], month: parts[1] - 1 });
            }
        } else {
            const now = new Date();
            setCalendarViewDate({ year: now.getFullYear(), month: now.getMonth() });
        }
        if (sourceLoad) {
            const { history, createdAt, id, scheduledVolume, loadedVolume, ...editableLoad } = sourceLoad;
            const newSequenceId = loads.length > 0 ? Math.max(...loads.map(c => c.sequenceId)) + 1 : 101;
            const calcType = editableLoad.freightCalculationType || editableLoad.freightLegs?.[0]?.freightCalculationType || FreightCalculationType.PerTon;
            const legs = editableLoad.freightLegs && editableLoad.freightLegs.length > 0
                ? editableLoad.freightLegs.map(l => ({
                    companyFreightValuePerTon: l.companyFreightValuePerTon || 0,
                    companyFreightHasToll: l.companyFreightHasToll ?? editableLoad.companyFreightHasToll ?? false,
                    driverFreightValuePerTon: l.driverFreightValuePerTon || 0,
                    driverFreightHasToll: l.driverFreightHasToll ?? editableLoad.driverFreightHasToll ?? false,
                    driverFreightValuePerTonPf: l.driverFreightValuePerTonPf ?? l.driverFreightValuePerTon ?? 0,
                    driverFreightPfHasToll: l.driverFreightPfHasToll ?? editableLoad.driverFreightPfHasToll ?? false,
                    disablePfFreight: !!l.disablePfFreight,
                    hasIcms: !!l.hasIcms,
                    icmsPercentage: l.icmsPercentage || 0,
                    freightCalculationType: l.freightCalculationType || calcType,
                    icmsValue: l.icmsValue || editableLoad.icmsValue || 0,
                  }))
                : [{
                    companyFreightValuePerTon: editableLoad.companyFreightValuePerTon || 0,
                    companyFreightHasToll: editableLoad.companyFreightHasToll || false,
                    driverFreightValuePerTon: editableLoad.driverFreightValuePerTon || 0,
                    driverFreightHasToll: editableLoad.driverFreightHasToll || false,
                    driverFreightValuePerTonPf: editableLoad.driverFreightValuePerTon || 0,
                    driverFreightPfHasToll: editableLoad.driverFreightPfHasToll || false,
                    disablePfFreight: false,
                    hasIcms: editableLoad.hasIcms,
                    icmsPercentage: editableLoad.icmsPercentage,
                    freightCalculationType: calcType,
                    icmsValue: editableLoad.icmsValue || 0,
                  }];
            
            while (legs.length < 2) {
                legs.push({ companyFreightValuePerTon: 0, companyFreightHasToll: false, driverFreightValuePerTon: 0, driverFreightHasToll: false, driverFreightValuePerTonPf: 0, driverFreightPfHasToll: false, disablePfFreight: false, hasIcms: false, icmsPercentage: 0, freightCalculationType: calcType, icmsValue: 0 });
            }

            const normalizedAllowed = normalizeAllowedVehicleTypes(editableLoad.allowedVehicleTypes);
            const resolvedAllowed = (normalizedAllowed && normalizedAllowed.length > 0)
                ? normalizedAllowed.map(v => ({ setType: v.setType, bodyTypes: [...v.bodyTypes] }))
                : (isDuplicating ? createDefaultAllowedVehicleTypes() : []);

            const resolvedSchedule = isDuplicating
                ? (editableLoad.dailySchedule || []).filter(ds => ds.date >= todayStr).map(ds => ({ ...ds }))
                : (editableLoad.dailySchedule || []).map(ds => ({ ...ds }));
            
            setLoad({ 
                ...editableLoad, 
                sequenceId: isDuplicating ? newSequenceId : editableLoad.sequenceId,
                status: isDuplicating ? CargoStatus.EmAndamento : editableLoad.status,
                createdById: isDuplicating ? currentUser.id : editableLoad.createdById,
                freightCalculationType: calcType,
                icmsValue: editableLoad.icmsValue || 0,
                freightLegs: legs, 
                dailySchedule: resolvedSchedule,
                observations: editableLoad.observations || '',
                attachments: [...(editableLoad.attachments || [])],
                allowedVehicleTypes: resolvedAllowed,
                salespersonName: editableLoad.salespersonName || '',
                salespersonCommissionPerTon: editableLoad.salespersonCommissionPerTon || 0,
                originLocation: editableLoad.originLocation || '',
                destinationLocation: editableLoad.destinationLocation || '',
                originCoords: editableLoad.originCoords ? { ...editableLoad.originCoords } : undefined,
                destinationCoords: editableLoad.destinationCoords ? { ...editableLoad.destinationCoords } : undefined,
                branchId: editableLoad.branchId,
                billingBranchKey: editableLoad.billingBranchKey,
                schedulingSystemUrl: editableLoad.schedulingSystemUrl || '',
                schedulingUser: editableLoad.schedulingUser || '',
                schedulingPassword: editableLoad.schedulingPassword || '',
                allowedProfiles: (editableLoad.allowedProfiles && editableLoad.allowedProfiles.length > 0) ? editableLoad.allowedProfiles.filter(p => p !== UserProfile.Desenvolvedor) : [...DEFAULT_CARGO_ALLOWED_PROFILES],
                allowedUserIds: (editableLoad.allowedUserIds && editableLoad.allowedUserIds.length > 0) ? [...editableLoad.allowedUserIds] : internalUsers.map(u => u.id),
                tmsLoteNumber: isDuplicating ? '' : (editableLoad.tmsLoteNumber || ''),
                clientCnpj: editableLoad.clientCnpj || '',
                clientBranchId: editableLoad.clientBranchId || '',
                isExport: editableLoad.isExport !== undefined ? editableLoad.isExport : undefined,
                orderNumber: editableLoad.orderNumber || (editableLoad as any).numeroPedido || '',
                packaging: editableLoad.packaging || 'Granel',
                financialCostEnabled: editableLoad.financialCostEnabled ?? false,
                financialCostMonthlyRate: editableLoad.financialCostMonthlyRate || 0,
                financialCostDaysTerm: editableLoad.financialCostDaysTerm || 30,
                financialCostBaseDays: editableLoad.financialCostBaseDays || 30,
                financialCostEffectiveRate: editableLoad.financialCostEffectiveRate || 0,
                financialCostPerTon: editableLoad.financialCostPerTon || 0,
                financialCostTotal: editableLoad.financialCostTotal || 0,
                autoEmailConfig: cloneAutoEmailConfig(editableLoad.autoEmailConfig),
            });
            setHasMultiLeg(editableLoad.freightLegs ? editableLoad.freightLegs.length > 1 : false);
            setShowSalesperson(!!editableLoad.salespersonName);
            setShowFinancialCost(Boolean(editableLoad.financialCostEnabled || (editableLoad.financialCostMonthlyRate && editableLoad.financialCostMonthlyRate > 0)));
        } else {
            const { scheduledVolume, loadedVolume, ...initialState } = getInitialState();
            const initClient = clients.find(c => c.id === initialState.clientId);
            const initSalesperson = initClient?.salespersonName || initialState.salespersonName || '';
            const initCommission = initClient?.salespersonCommissionPerTon !== undefined && initClient.salespersonCommissionPerTon > 0
              ? initClient.salespersonCommissionPerTon
              : (initialState.salespersonCommissionPerTon || 0);

            setLoad({
              ...initialState,
              salespersonName: initSalesperson,
              salespersonCommissionPerTon: initCommission,
              financialCostDaysTerm: initClient?.paymentTerm || 30,
              createdById: currentUser.id,
              allowedUserIds: internalUsers.map(u => u.id)
            });
            setHasMultiLeg(false);
            setShowSalesperson(Boolean(initSalesperson));
            setShowFinancialCost(false);
        }
    }
    prevIsOpen.current = isOpen;
  }, [isOpen, initialStep, currentUser, internalUsers, loadToEdit, loadToDuplicate]);

  // Busca sugestão de valores com base no histórico de cargas ou cotações no raio de 150km
  useEffect(() => {
    if (!isOpen || !load.origin || !load.destination) {
      setRouteSuggestion(null);
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingSuggestion(true);
      try {
        const suggestion = await findRouteHistorySuggestion(load.origin, load.destination, loads);
        setRouteSuggestion(suggestion);
        setAppliedSuggestion(false);
      } catch (err) {
        console.warn('[LoadFormModal] Erro ao buscar sugestão de rota:', err);
      } finally {
        setLoadingSuggestion(false);
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [isOpen, load.origin, load.destination, loads]);

  const handleApplyLoadSuggestion = (sug: RouteHistorySuggestion) => {
    handleLegChange(0, 'companyFreightValuePerTon', sug.companyFreightRate);
    handleLegChange(0, 'driverFreightValuePerTon', sug.driverFreightRate);
    handleLegChange(0, 'driverFreightValuePerTonPf', sug.driverFreightRate);
    setAppliedSuggestion(true);
    showToast(`Valores da ${sug.source === 'cargo' ? 'última carga' : 'última cotação'} aplicados com sucesso!`, 'success');
  };
  
  // Financial & Margin Calculations
  const { 
    totalCompanyFreight, 
    totalDriverFreightPj, 
    totalDriverFreightPf, 
    marginPjPercentage, 
    marginPfPercentage, 
    hasCompanyToll, 
    hasDriverPjToll, 
    hasDriverPfToll,
    displayCompanyFreightTotal,
    displayDriverFreightPjTotal,
    displayDriverFreightPfTotal,
    isFinCostActive,
    effectiveFinancialRate,
    financialCostPerTon,
    financialCostTotal
  } = useMemo(() => {
    const legs = load.freightLegs || [];
    const activeLegs = hasMultiLeg ? legs.slice(0, 2) : legs.slice(0, 1);
    const calcType = load.freightCalculationType || FreightCalculationType.PerTon;
    const isFixed = calcType === FreightCalculationType.Fixed;
    const isPlusIcms = calcType === FreightCalculationType.PerTonPlusIcms;
    const volumeRef = load.totalVolume || 1;

    const totalCompanyFreight = activeLegs.reduce((sum, leg) => sum + (leg.companyFreightValuePerTon || 0), 0);
    const totalDriverFreightPj = activeLegs.reduce((sum, leg) => sum + (leg.driverFreightValuePerTon || 0), 0);
    const totalDriverFreightPf = activeLegs.reduce((sum, leg) => sum + (leg.disablePfFreight ? 0 : (leg.driverFreightValuePerTonPf ?? (leg.driverFreightValuePerTon || 0))), 0);
    const totalIcmsValue = activeLegs.reduce((sum, leg) => sum + (leg.icmsValue || 0), 0);
    
    const hasCompanyToll = activeLegs.some(leg => leg.companyFreightHasToll);
    const hasDriverPjToll = activeLegs.some(leg => leg.driverFreightHasToll);
    const hasDriverPfToll = activeLegs.some(leg => leg.driverFreightPfHasToll);

    let displayCompanyFreightTotal = 0;
    let displayDriverFreightPjTotal = 0;
    let displayDriverFreightPfTotal = 0;

    let totalNetCompanyValue = 0;
    let totalDriverCostPj = 0;
    let totalDriverCostPf = 0;

    if (isFixed) {
      // Frete Fechado: valores já são o total fixo
      displayCompanyFreightTotal = totalCompanyFreight;
      displayDriverFreightPjTotal = totalDriverFreightPj;
      displayDriverFreightPfTotal = totalDriverFreightPf;

      const icmsRate = activeLegs[0]?.hasIcms ? (activeLegs[0].icmsPercentage || 0) / 100 : 0;
      totalNetCompanyValue = totalCompanyFreight * (1 - icmsRate);
      totalDriverCostPj = totalDriverFreightPj;
      totalDriverCostPf = totalDriverFreightPf;
    } else if (isPlusIcms) {
      // VLR P/ton + ICMS: ICMS é calculado pelo percentual (%) sobre o valor do frete empresa por tonelada
      const totalIcmsCalculated = activeLegs.reduce((sum, leg) => {
        const rate = (leg.icmsPercentage || 0) / 100;
        return sum + ((leg.companyFreightValuePerTon || 0) * rate * volumeRef);
      }, 0);

      displayCompanyFreightTotal = (totalCompanyFreight * volumeRef) + totalIcmsCalculated;
      displayDriverFreightPjTotal = totalDriverFreightPj * volumeRef;
      displayDriverFreightPfTotal = totalDriverFreightPf * volumeRef;

      // Líquido da empresa = Frete Empresa total sem ICMS = totalCompanyFreight * volumeRef
      totalNetCompanyValue = totalCompanyFreight * volumeRef;
      totalDriverCostPj = displayDriverFreightPjTotal;
      totalDriverCostPf = displayDriverFreightPfTotal;
    } else {
      // Por Tonelada: R$/ton
      displayCompanyFreightTotal = totalCompanyFreight;
      displayDriverFreightPjTotal = totalDriverFreightPj;
      displayDriverFreightPfTotal = totalDriverFreightPf;

      totalNetCompanyValue = activeLegs.reduce((sum, leg) => {
        const icmsRate = leg.hasIcms ? (leg.icmsPercentage || 0) / 100 : 0;
        return sum + ((leg.companyFreightValuePerTon || 0) * (1 - icmsRate));
      }, 0);
      totalDriverCostPj = totalDriverFreightPj;
      totalDriverCostPf = totalDriverFreightPf;
    }

    const totalCommission = isFixed
      ? (load.salespersonCommissionPerTon || 0)
      : (load.salespersonCommissionPerTon || 0) * (isPlusIcms ? volumeRef : 1);

    // Custo Financeiro
    const isFinCostActive = showFinancialCost && Boolean(load.financialCostEnabled);
    const finMonthlyRate = isFinCostActive ? (Number(load.financialCostMonthlyRate) || 0) : 0;
    const finDaysTerm = isFinCostActive ? (Number(load.financialCostDaysTerm) || 0) : 0;
    const finBaseDays = isFinCostActive ? (Number(load.financialCostBaseDays) || 30) : 30;
    const effectiveFinancialRate = finBaseDays > 0 ? (finMonthlyRate * (finDaysTerm / finBaseDays)) : 0;

    let financialCostValue = 0;
    let financialCostPerTon = 0;
    let financialCostTotal = 0;

    if (isFixed) {
      financialCostValue = Number((totalCompanyFreight * (effectiveFinancialRate / 100)).toFixed(2));
      financialCostTotal = financialCostValue;
      financialCostPerTon = (load.totalVolume && load.totalVolume > 0) ? Number((financialCostTotal / load.totalVolume).toFixed(2)) : 0;
    } else if (isPlusIcms) {
      financialCostPerTon = Number((totalCompanyFreight * (effectiveFinancialRate / 100)).toFixed(2));
      financialCostValue = Number(((totalCompanyFreight * volumeRef) * (effectiveFinancialRate / 100)).toFixed(2));
      financialCostTotal = Number(((totalCompanyFreight * (load.totalVolume || 0)) * (effectiveFinancialRate / 100)).toFixed(2));
    } else {
      // Per Ton
      financialCostPerTon = Number((totalCompanyFreight * (effectiveFinancialRate / 100)).toFixed(2));
      financialCostValue = financialCostPerTon;
      financialCostTotal = Number(((totalCompanyFreight * (load.totalVolume || 0)) * (effectiveFinancialRate / 100)).toFixed(2));
    }
    
    // PJ Margin
    const netProfitPj = totalNetCompanyValue - totalDriverCostPj - totalCommission - financialCostValue;
    const marginPj = (totalNetCompanyValue > 0) ? (netProfitPj / totalNetCompanyValue) * 100 : 0;
    const marginPjPercentage = isNaN(marginPj) || !isFinite(marginPj) ? '0,00%' : `${marginPj.toFixed(2).replace('.', ',')}%`;

    // PF Margin
    const netProfitPf = totalNetCompanyValue - totalDriverCostPf - totalCommission - financialCostValue;
    const marginPf = (totalNetCompanyValue > 0) ? (netProfitPf / totalNetCompanyValue) * 100 : 0;
    const marginPfPercentage = isNaN(marginPf) || !isFinite(marginPf) ? '0,00%' : `${marginPf.toFixed(2).replace('.', ',')}%`;

    return { 
      totalCompanyFreight, 
      totalDriverFreightPj, 
      totalDriverFreightPf, 
      marginPjPercentage, 
      marginPfPercentage, 
      hasCompanyToll, 
      hasDriverPjToll, 
      hasDriverPfToll,
      displayCompanyFreightTotal,
      displayDriverFreightPjTotal,
      displayDriverFreightPfTotal,
      isFinCostActive,
      effectiveFinancialRate,
      financialCostPerTon,
      financialCostTotal
    };
  }, [load.freightLegs, hasMultiLeg, load.salespersonCommissionPerTon, load.freightCalculationType, load.totalVolume, showFinancialCost, load.financialCostEnabled, load.financialCostMonthlyRate, load.financialCostDaysTerm, load.financialCostBaseDays]);

  const locationsList = useMemo(() => locations || getExpedidoresRecebedores(), [locations]);
  const contractsList = useMemo(() => contracts || getContracts(), [contracts]);
  const originContracts = useMemo(
    () => contractsList.filter(c => c.type === 'origem' && (c.status === 'Ativo' || c.id === load.originContractId)),
    [contractsList, load.originContractId]
  );
  const destinationContracts = useMemo(
    () => contractsList.filter(c => c.type === 'destino' && (c.status === 'Ativo' || c.id === load.destinationContractId)),
    [contractsList, load.destinationContractId]
  );

  const originLocationData = useMemo(() => {
    if (!load.originLocation?.trim()) return null;
    return locationsList.find(l => l.name.trim().toLowerCase() === load.originLocation?.trim().toLowerCase()) || null;
  }, [load.originLocation, locationsList]);

  const billingBranchCheck = useMemo(
    () => evaluateOriginBillingBranch(load.origin, load.originLocation, branches),
    [load.origin, load.originLocation, branches]
  );

  // Quando a UF de origem passar a ser de um estado com filial própria (MG, SP, GO, PR),
  // limpa a seleção manual de filial faturadora para manter o enquadramento automático.
  useEffect(() => {
    if (!billingBranchCheck.requiresSelection && load.billingBranchKey) {
      setLoad(prev => (prev.billingBranchKey ? { ...prev, billingBranchKey: undefined } : prev));
    }
  }, [billingBranchCheck.requiresSelection, load.billingBranchKey]);

  const destinationLocationData = useMemo(() => {
    if (!load.destinationLocation?.trim()) return null;
    return locationsList.find(l => l.name.trim().toLowerCase() === load.destinationLocation?.trim().toLowerCase()) || null;
  }, [load.destinationLocation, locationsList]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target;
    const formattedValue = autoFormatInput(name, value);
    
    if (type === 'checkbox') {
        const checked = (e.target as HTMLInputElement).checked;
        setLoad(prev => ({ ...prev, [name]: checked }));
    } else if (type === 'number') {
        setLoad(prev => ({ ...prev, [name]: parseFloat(value) || 0 }));
    }
    else {
        // Sugestão de Link do Maps ao selecionar Local cadastrado
        if (name === 'originLocation' && formattedValue) {
          const match = locationsList.find(l => l.name.trim().toLowerCase() === formattedValue.trim().toLowerCase());
          if (match?.mapLink && !load.originMapLink) {
            setLoad(prev => ({ ...prev, originLocation: formattedValue, originMapLink: match.mapLink }));
            return;
          }
        }
        if (name === 'destinationLocation' && formattedValue) {
          const match = locationsList.find(l => l.name.trim().toLowerCase() === formattedValue.trim().toLowerCase());
          if (match?.mapLink && !load.destinationMapLink) {
            setLoad(prev => ({ ...prev, destinationLocation: formattedValue, destinationMapLink: match.mapLink }));
            return;
          }
        }
        setLoad(prev => ({ ...prev, [name]: formattedValue }));
    }
  };

  const handleLegChange = (index: number, field: keyof FreightLeg, value: string | number | boolean) => {
    setLoad(prev => {
        const newLegs = [...(prev.freightLegs || [])];
        const legToUpdate = { ...newLegs[index] };
        
        let finalValue = value;
        if (field === 'companyFreightValuePerTon' || field === 'driverFreightValuePerTon' || field === 'driverFreightValuePerTonPf' || field === 'icmsPercentage' || field === 'icmsValue') {
            finalValue = parseFloat(value as string) || 0;
        }

        (legToUpdate as any)[field] = finalValue;
        
        // Ao marcar ou desmarcar + Pedágio no Frete Empresa, replica automaticamente no Frete Motorista PJ e PF
        if (field === 'companyFreightHasToll') {
            const hasToll = Boolean(value);
            legToUpdate.companyFreightHasToll = hasToll;
            legToUpdate.driverFreightHasToll = hasToll;
            legToUpdate.driverFreightPfHasToll = hasToll;
        }

        if (field === 'hasIcms' && value === false) {
            legToUpdate.icmsPercentage = 0;
        }
        
        newLegs[index] = legToUpdate;
        return { ...prev, freightLegs: newLegs };
    });
  };
  
  const handleAttachmentClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files) {
          const newFileNames = Array.from(files).map((file: File) => file.name);
          setLoad(prev => ({
              ...prev,
              attachments: [...(prev.attachments || []), ...newFileNames.filter(name => !(prev.attachments || []).includes(name))]
          }));
      }
      e.target.value = '';
  };

  const handleRemoveAttachment = (fileName: string) => {
      setLoad(prev => ({
          ...prev,
          attachments: (prev.attachments || []).filter(name => name !== fileName)
      }));
  };

  // --- Disparo Automático de E-mail por Carga ---
  const currentAutoEmailConfig: CargoAutoEmailConfig = load.autoEmailConfig || createDefaultAutoEmailConfig();

  const selectedClientEmailHint = useMemo(() => {
    const cli = clients.find(c => c.id === load.clientId);
    const branch = cli?.secondaryCnpjs?.find(b => b.id === load.clientBranchId || b.cnpj === load.clientCnpj);
    const raw = (branch?.email || cli?.email || '').trim().toLowerCase();
    return raw && isValidEmailAddress(raw) ? raw : '';
  }, [clients, load.clientId, load.clientBranchId, load.clientCnpj]);

  const parseRawEmailTokens = (rawText: string): { valid: string[]; invalid: string[] } => {
    const tokens = String(rawText || '')
      .split(/[\s,;]+/)
      .map(t => t.trim().toLowerCase())
      .filter(Boolean);
    const valid: string[] = [];
    const invalid: string[] = [];
    for (const tok of tokens) {
      if (isValidEmailAddress(tok)) {
        if (!valid.includes(tok)) valid.push(tok);
      } else {
        invalid.push(tok);
      }
    }
    return { valid, invalid };
  };

  const handleToggleAutoEmailMaster = (enabled: boolean) => {
    setLoad(prev => {
      const base = cloneAutoEmailConfig(prev.autoEmailConfig);
      return {
        ...prev,
        autoEmailConfig: {
          ...base,
          enabled,
        },
      };
    });
  };

  const handleToggleAutoEmailRule = (ruleKey: 'onLoadingRelease' | 'onFiscalRelease', enabled: boolean) => {
    setLoad(prev => {
      const base = cloneAutoEmailConfig(prev.autoEmailConfig);
      const currentRule = base[ruleKey] || { enabled: false, recipients: [] };
      return {
        ...prev,
        autoEmailConfig: {
          ...base,
          enabled: enabled ? true : base.enabled,
          [ruleKey]: {
            ...currentRule,
            enabled,
          },
        },
      };
    });
  };

  const handleAddAutoEmails = (ruleKey: 'onLoadingRelease' | 'onFiscalRelease', rawText: string) => {
    const { valid, invalid } = parseRawEmailTokens(rawText);
    if (invalid.length > 0) {
      showToast(`E-mail inválido ignorado: ${invalid.join(', ')}`, 'warning');
    }
    if (valid.length === 0) return;

    setLoad(prev => {
      const base = cloneAutoEmailConfig(prev.autoEmailConfig);
      const currentRule = base[ruleKey] || { enabled: false, recipients: [] };
      const merged = Array.from(new Set([...currentRule.recipients, ...valid]));
      return {
        ...prev,
        autoEmailConfig: {
          ...base,
          enabled: true,
          [ruleKey]: {
            enabled: true,
            recipients: merged,
          },
        },
      };
    });

    if (ruleKey === 'onLoadingRelease') setLoadingEmailInput('');
    else setFiscalEmailInput('');
  };

  const handleRemoveAutoEmail = (ruleKey: 'onLoadingRelease' | 'onFiscalRelease', emailToRemove: string) => {
    setLoad(prev => {
      const base = cloneAutoEmailConfig(prev.autoEmailConfig);
      const currentRule = base[ruleKey] || { enabled: false, recipients: [] };
      return {
        ...prev,
        autoEmailConfig: {
          ...base,
          [ruleKey]: {
            ...currentRule,
            recipients: currentRule.recipients.filter(e => e !== emailToRemove),
          },
        },
      };
    });
  };

  const handleCopyRule1EmailsToRule2 = () => {
    const r1Emails = currentAutoEmailConfig.onLoadingRelease?.recipients || [];
    if (r1Emails.length === 0) {
      showToast('Adicione ao menos um e-mail na Regra 1 primeiro.', 'warning');
      return;
    }
    handleAddAutoEmails('onFiscalRelease', r1Emails.join(', '));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Se o usuário apertar Enter no teclado virtual do celular em passos intermediários, apenas avança para o próximo passo
    if (step < STEPS.length) {
      nextStep();
      return;
    }

    if (isSubmitting) return;

    if (billingBranchCheck.requiresSelection && !load.billingBranchKey) {
      setStep(1);
      showToast(
        `A cidade de origem (${billingBranchCheck.originUf}) não possui filial cadastrada. Informe obrigatoriamente a Filial responsável pelo faturamento.`,
        'warning'
      );
      return;
    }

    if (load.isExport === undefined) {
      showToast('Por favor, informe obrigatoriamente se a carga é de exportação ou mercado interno.', 'warning');
      return;
    }

    // Consolida eventuais e-mails digitados nos campos de disparo automático sem apertar Enter
    const normalizedAutoEmailConfig = cloneAutoEmailConfig(load.autoEmailConfig);
    if (loadingEmailInput.trim()) {
      const { valid } = parseRawEmailTokens(loadingEmailInput);
      if (valid.length > 0 && normalizedAutoEmailConfig.onLoadingRelease) {
        normalizedAutoEmailConfig.onLoadingRelease.recipients = Array.from(
          new Set([...normalizedAutoEmailConfig.onLoadingRelease.recipients, ...valid])
        );
      }
    }
    if (fiscalEmailInput.trim()) {
      const { valid } = parseRawEmailTokens(fiscalEmailInput);
      if (valid.length > 0 && normalizedAutoEmailConfig.onFiscalRelease) {
        normalizedAutoEmailConfig.onFiscalRelease.recipients = Array.from(
          new Set([...normalizedAutoEmailConfig.onFiscalRelease.recipients, ...valid])
        );
      }
    }

    if (normalizedAutoEmailConfig.enabled) {
      if (
        normalizedAutoEmailConfig.onLoadingRelease?.enabled &&
        normalizedAutoEmailConfig.onLoadingRelease.recipients.length === 0
      ) {
        setStep(1);
        showToast('Regra 1 (Ordem de Carregamento) está ativa: informe ao menos um e-mail destinatário ou desative a regra.', 'warning');
        return;
      }
      if (
        normalizedAutoEmailConfig.onFiscalRelease?.enabled &&
        normalizedAutoEmailConfig.onFiscalRelease.recipients.length === 0
      ) {
        setStep(1);
        showToast('Regra 2 (CT-e, MDF-e e Nota) está ativa: informe ao menos um e-mail destinatário ou desative a regra.', 'warning');
        return;
      }
    }

    setIsSubmitting(true);

    try {
      const activeLegs = hasMultiLeg ? (load.freightLegs || []).slice(0, 2) : (load.freightLegs || []).slice(0, 1);
      const calcType = load.freightCalculationType || FreightCalculationType.PerTon;
      const isPlusIcmsType = calcType === FreightCalculationType.PerTonPlusIcms;
      const totalIcms = isPlusIcmsType
        ? activeLegs.reduce((sum, leg) => sum + ((leg.companyFreightValuePerTon || 0) * ((leg.icmsPercentage || 0) / 100) * (load.totalVolume || 1)), 0)
        : activeLegs.reduce((sum, leg) => sum + (leg.icmsValue || 0), 0);

      // Prioriza coordenadas exatas dos links do Google Maps (quando informados), com fallback para geocodificação da cidade
      const [originMapsCoords, destMapsCoords] = await Promise.all([
          resolveCoordsFromMapsLink(load.originMapLink),
          resolveCoordsFromMapsLink(load.destinationMapLink),
      ]);
      const [originCoords, destinationCoords] = await Promise.all([
          originMapsCoords ? Promise.resolve(originMapsCoords) : geocodeCity(load.origin),
          destMapsCoords ? Promise.resolve(destMapsCoords) : geocodeCity(load.destination),
      ]);

      const finalLoadData = {
          ...load,
          billingBranchKey: billingBranchCheck.requiresSelection ? load.billingBranchKey : undefined,
          freightCalculationType: calcType,
          companyFreightValuePerTon: totalCompanyFreight,
          companyFreightHasToll: activeLegs.some(leg => leg.companyFreightHasToll),
          driverFreightValuePerTon: totalDriverFreightPj,
          driverFreightHasToll: activeLegs.some(leg => leg.driverFreightHasToll),
          driverFreightPfHasToll: activeLegs.some(leg => leg.driverFreightPfHasToll),
          icmsValue: totalIcms,
          freightLegs: activeLegs.map(leg => ({ 
            ...leg, 
            freightCalculationType: calcType,
            hasIcms: isPlusIcmsType ? true : leg.hasIcms,
            icmsValue: isPlusIcmsType 
              ? (leg.companyFreightValuePerTon || 0) * ((leg.icmsPercentage || 0) / 100)
              : leg.icmsValue
          })),
          hasIcms: isPlusIcmsType ? true : (activeLegs[0]?.hasIcms || false),
          icmsPercentage: activeLegs[0]?.icmsPercentage || 0,
          originCoords: originCoords || undefined,
          destinationCoords: destinationCoords || undefined,
          financialCostEnabled: isFinCostActive,
          financialCostMonthlyRate: isFinCostActive ? (Number(load.financialCostMonthlyRate) || 0) : 0,
          financialCostDaysTerm: isFinCostActive ? (Number(load.financialCostDaysTerm) || 30) : 30,
          financialCostBaseDays: isFinCostActive ? (Number(load.financialCostBaseDays) || 30) : 30,
          financialCostEffectiveRate: Number(effectiveFinancialRate.toFixed(2)),
          financialCostPerTon: Number(financialCostPerTon.toFixed(2)),
          financialCostTotal: Number(financialCostTotal.toFixed(2)),
          autoEmailConfig: normalizedAutoEmailConfig,
      };

      // Sincronização automática com o cadastro de Expedidor/Recebedor
      try {
        if (load.originLocation && load.originLocation.trim()) {
          saveExpedidorRecebedor({
            name: load.originLocation.trim(),
            classification: 'Ambos',
            mapLink: load.originMapLink || undefined,
            city: load.origin || undefined
          });
        }
        if (load.destinationLocation && load.destinationLocation.trim()) {
          saveExpedidorRecebedor({
            name: load.destinationLocation.trim(),
            classification: 'Ambos',
            mapLink: load.destinationMapLink || undefined,
            city: load.destination || undefined
          });
        }
      } catch (locErr) {
        console.warn('Erro ao sincronizar expedidor/recebedor automático:', locErr);
      }

      if (loadToEdit) {
        onSave({
          ...loadToEdit, 
          ...finalLoadData,
          scheduledVolume: loadToEdit.scheduledVolume,
          loadedVolume: loadToEdit.loadedVolume,
        });
      } else {
        onSave({
          ...finalLoadData,
          scheduledVolume: 0,
          loadedVolume: 0,
        });
      }
    } catch (err) {
      console.error('Error saving load:', err);
    } finally {
      setIsSubmitting(false);
    }
  };
  
  useEffect(() => {
    if (!isScheduleCalendarOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (scheduleCalendarRef.current && !scheduleCalendarRef.current.contains(event.target as Node)) {
        setIsScheduleCalendarOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsScheduleCalendarOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isScheduleCalendarOpen]);

  const existingScheduleMap = useMemo(() => {
    const map = new Map<string, DailyScheduleEntry>();
    (load.dailySchedule || []).forEach(entry => {
      map.set(entry.date, entry);
    });
    return map;
  }, [load.dailySchedule]);

  const scheduleCalendarCells = useMemo(() => {
    const { year, month } = calendarViewDate;
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateStr: string; day: number } | null> = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({ dateStr: formatCalendarYMD(year, month, day), day });
    }
    return cells;
  }, [calendarViewDate]);

  const handleToggleScheduleDate = (dateStr: string, shiftKey = false) => {
    if (existingScheduleMap.has(dateStr)) {
      const formatted = new Date(dateStr + 'T00:00:00').toLocaleDateString('pt-BR');
      showToast(`A data ${formatted} já está na timeline de programação.`, 'warning');
      return;
    }

    if (shiftKey && lastClickedScheduleDate) {
      const [startStr, endStr] = lastClickedScheduleDate <= dateStr
        ? [lastClickedScheduleDate, dateStr]
        : [dateStr, lastClickedScheduleDate];
      const [sy, sm, sd] = startStr.split('-').map(Number);
      const [ey, em, ed] = endStr.split('-').map(Number);
      const rangeDates: string[] = [];
      const cursor = new Date(sy, sm - 1, sd);
      const endDate = new Date(ey, em - 1, ed);
      while (cursor <= endDate) {
        const ymd = formatCalendarYMD(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
        if (!existingScheduleMap.has(ymd)) {
          rangeDates.push(ymd);
        }
        cursor.setDate(cursor.getDate() + 1);
      }
      setSelectedScheduleDates(prev => Array.from(new Set([...prev, ...rangeDates])).sort());
      setLastClickedScheduleDate(dateStr);
      return;
    }

    setSelectedScheduleDates(prev => {
      if (prev.includes(dateStr)) {
        return prev.filter(d => d !== dateStr);
      }
      return [...prev, dateStr].sort();
    });
    setLastClickedScheduleDate(dateStr);
  };

  const handleSelectMonthWeekdays = () => {
    const { year, month } = calendarViewDate;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const weekdays: string[] = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const dow = new Date(year, month, day).getDay();
      if (dow >= 1 && dow <= 5) {
        const ymd = formatCalendarYMD(year, month, day);
        if (!existingScheduleMap.has(ymd)) {
          weekdays.push(ymd);
        }
      }
    }
    if (weekdays.length === 0) {
      showToast('Todos os dias úteis deste mês já estão na timeline.', 'warning');
      return;
    }
    setSelectedScheduleDates(prev => Array.from(new Set([...prev, ...weekdays])).sort());
  };

  const handleNavigateCalendarMonth = (delta: number) => {
    setCalendarViewDate(prev => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const handleAddSchedule = () => {
    if (selectedScheduleDates.length === 0) {
        showToast('Por favor, selecione ao menos uma data no calendário.', 'warning');
        return;
    }
    if (!newScheduleTonnage || newScheduleTonnage <= 0) {
        showToast('Informe a quantidade de toneladas previstas para as datas selecionadas.', 'warning');
        return;
    }

    const entries: DailyScheduleEntry[] = [];
    const existing = new Set((load.dailySchedule || []).map(e => e.date));
    const skipped: string[] = [];

    for (const dateStr of [...selectedScheduleDates].sort()) {
        if (existing.has(dateStr)) {
            skipped.push(new Date(dateStr + 'T00:00:00').toLocaleDateString('pt-BR'));
        } else {
            entries.push({
                date: dateStr,
                type: newScheduleType,
                tonnage: newScheduleTonnage,
            });
        }
    }

    if (entries.length === 0) {
        showToast('Todas as datas selecionadas já possuem programação.', 'warning');
        return;
    }

    if (skipped.length > 0) {
        showToast(`${entries.length} dia(s) adicionado(s). Ignorados (já existiam): ${skipped.join(', ')}.`, 'warning');
    }

    setLoad(prev => ({
        ...prev,
        dailySchedule: [...(prev.dailySchedule || []), ...entries].sort((a,b) => a.date.localeCompare(b.date)),
    }));
    
    setSelectedScheduleDates([]);
    setLastClickedScheduleDate(null);
    setIsScheduleCalendarOpen(false);
    setNewScheduleType(DailyScheduleType.Livre);
    setNewScheduleTonnage(undefined);
  };

  const handleRemoveSchedule = (dateToRemove: string) => {
      setLoad(prev => ({
          ...prev,
          dailySchedule: (prev.dailySchedule || []).filter(e => e.date !== dateToRemove),
      }));
  };

  const handleToggleBodyType = (bt: VehicleBodyType) => {
    setCurrentBodyTypes(prev => 
        prev.includes(bt) ? prev.filter(p => p !== bt) : [...prev, bt]
    );
  };
  
  const handleAddAllowedType = () => {
    if (currentBodyTypes.length === 0) {
        showToast("Selecione ao menos um tipo de carroceria.", 'warning');
        return;
    }
    setLoad(prev => {
        const allowedTypes = prev.allowedVehicleTypes || [];
        const existingIndex = allowedTypes.findIndex(avt => avt.setType === currentSetType);
        
        if (existingIndex !== -1) {
            const updatedTypes = [...allowedTypes];
            const existingEntry = updatedTypes[existingIndex];
            const newBodyTypes = [...new Set([...existingEntry.bodyTypes, ...currentBodyTypes])];
            updatedTypes[existingIndex] = { ...existingEntry, bodyTypes: newBodyTypes };
            return { ...prev, allowedVehicleTypes: updatedTypes };
        } else {
            return {
                ...prev,
                allowedVehicleTypes: [
                    ...(prev.allowedVehicleTypes || []),
                    { setType: currentSetType, bodyTypes: currentBodyTypes }
                ]
            };
        }
    });
    setCurrentBodyTypes([]);
  };

  const handleRemoveAllowedType = (setTypeToRemove: VehicleSetType) => {
      setLoad(prev => ({
          ...prev,
          allowedVehicleTypes: prev.allowedVehicleTypes?.filter(avt => avt.setType !== setTypeToRemove)
      }));
  };

  const handleToggleAllowedRowBodyType = (setType: VehicleSetType, bt: VehicleBodyType) => {
      setLoad(prev => ({
          ...prev,
          allowedVehicleTypes: (prev.allowedVehicleTypes || []).map(avt => {
              if (avt.setType !== setType) return avt;
              const exists = avt.bodyTypes.includes(bt);
              if (exists && avt.bodyTypes.length === 1) {
                  showToast('Mantenha ao menos uma carroceria ou remova o conjunto.', 'warning');
                  return avt;
              }
              return {
                  ...avt,
                  bodyTypes: exists ? avt.bodyTypes.filter(b => b !== bt) : [...avt.bodyTypes, bt],
              };
          }),
      }));
  };

  const handleRestoreDefaultAllowedTypes = () => {
      setLoad(prev => ({
          ...prev,
          allowedVehicleTypes: createDefaultAllowedVehicleTypes(),
      }));
  };

  const handleClearAllAllowedTypes = () => {
      setLoad(prev => ({
          ...prev,
          allowedVehicleTypes: [],
      }));
  };

  const nextStep = () => {
    if (step === 1 && billingBranchCheck.requiresSelection && !load.billingBranchKey) {
      showToast(
        `A cidade de origem (${billingBranchCheck.originUf}) não possui filial cadastrada. Selecione obrigatoriamente a Filial responsável pelo faturamento.`,
        'warning'
      );
      return;
    }
    setStep(s => Math.min(s + 1, STEPS.length));
  };
  const prevStep = () => setStep(s => Math.max(s - 1, 1));

  if (!isOpen) return null;

  const leg1 = load.freightLegs?.[0] || { companyFreightValuePerTon: 0, companyFreightHasToll: false, driverFreightValuePerTon: 0, driverFreightHasToll: false, driverFreightValuePerTonPf: 0, driverFreightPfHasToll: false, disablePfFreight: false, hasIcms: false, icmsPercentage: 0 };
  const leg2 = load.freightLegs?.[1] || { companyFreightValuePerTon: 0, companyFreightHasToll: false, driverFreightValuePerTon: 0, driverFreightHasToll: false, driverFreightValuePerTonPf: 0, driverFreightPfHasToll: false, disablePfFreight: false, hasIcms: false, icmsPercentage: 0 };

  const modalContent = (
    <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-[90] flex justify-center items-center p-2 sm:p-3.5 overscroll-contain">
      <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl px-4 py-3 sm:px-5 sm:py-3.5 max-w-[1680px] w-full h-[94dvh] max-h-[94dvh] flex flex-col overflow-hidden border border-gray-100 dark:border-gray-700 transition-all overscroll-contain">
        
        {/* Compact Header: Title + Stepper + Close */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pb-2.5 mb-3 border-b dark:border-gray-700 shrink-0">
          <div className="flex items-center justify-between lg:justify-start gap-2.5 shrink-0 lg:mr-6">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white shrink-0">
                {loadToEdit ? 'Editar Carga' : loadToDuplicate ? 'Duplicar Carga' : 'Nova Carga'}
              </h2>
              {!loadToEdit && loadToDuplicate && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700 whitespace-nowrap">
                  Cópia da #{loadToDuplicate.sequenceId} · Nova Carga
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="lg:hidden p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors cursor-pointer"
              title="Fechar"
            >
              <XIcon className="w-5 h-5" />
            </button>
          </div>

          {/* Stepper Header */}
          <div className="flex items-center justify-between flex-1 max-w-3xl">
              {STEPS.map((s, i) => {
                const isCurrent = i + 1 === step;
                const isCompleted = i + 1 < step;
                return (
                  <React.Fragment key={s}>
                      <div className="flex items-center gap-2">
                          <div className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs transition-all duration-300 shrink-0 ${
                            isCurrent || isCompleted 
                              ? 'bg-[#0F5132] text-white shadow-sm shadow-emerald-900/20' 
                              : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                          }`}>
                              {i + 1}
                          </div>
                          <span className={`text-xs sm:text-sm font-semibold tracking-tight whitespace-nowrap ${
                            isCurrent || isCompleted 
                              ? 'text-gray-900 dark:text-white' 
                              : 'text-gray-400 dark:text-gray-500'
                          }`}>
                            {s}
                          </span>
                      </div>
                      {i < STEPS.length - 1 && (
                        <div className="flex-1 h-[2px] bg-gray-200 dark:bg-gray-700 mx-2.5 sm:mx-4" />
                      )}
                  </React.Fragment>
                );
              })}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors cursor-pointer shrink-0 ml-4"
            title="Fechar"
          >
            <XIcon className="w-5 h-5" />
          </button>
        </div>
        
        {/* Form */}
        <form 
          onSubmit={handleSubmit} 
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA') {
              e.preventDefault();
              if (step < STEPS.length) {
                nextStep();
              }
            }
          }}
          className="flex-1 flex flex-col min-h-0 overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto overscroll-contain space-y-3 pr-1.5">
          
          {/* STEP 1: Informações da Carga */}
          {step === 1 && (
            <div className="space-y-3">
                
                {/* Cliente Tomador e CNPJ Pagador */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div className="space-y-1">
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide">
                          Cliente Tomador (Empresa)
                        </label>
                        <select 
                          name="clientId" 
                          value={load.clientId} 
                          onChange={(e) => {
                            const newClientId = e.target.value;
                            const selClient = clients.find(c => c.id === newClientId);
                            const clientSalesperson = selClient?.salespersonName || '';
                            const clientCommission = selClient?.salespersonCommissionPerTon || 0;
                            
                            setLoad(prev => ({
                              ...prev,
                              clientId: newClientId,
                              clientCnpj: selClient?.cnpj || '',
                              clientBranchId: '',
                              salespersonName: clientSalesperson || prev.salespersonName || '',
                              salespersonCommissionPerTon: clientSalesperson
                                ? clientCommission
                                : (prev.salespersonCommissionPerTon || 0)
                            }));

                            if (clientSalesperson) {
                              setShowSalesperson(true);
                            }
                          }} 
                          className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 focus:border-transparent transition-all shadow-xs font-medium" 
                          required
                        >
                            {clients.map(c => (
                              <option key={c.id} value={c.id}>
                                {c.nomeFantasia || c.razaoSocial} {c.secondaryCnpjs && c.secondaryCnpjs.length > 0 ? `(${c.secondaryCnpjs.length + 1} CNPJs)` : `(${c.cnpj})`} {c.salespersonName ? `[Vendedor: ${c.salespersonName}]` : ''}
                              </option>
                            ))}
                        </select>
                    </div>

                    <div className="space-y-1">
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide">
                          CNPJ / Filial Pagadora
                        </label>
                        {(() => {
                          const selectedClient = clients.find(c => c.id === load.clientId);
                          const branches = selectedClient?.secondaryCnpjs || [];
                          
                          return (
                            <select
                              value={load.clientBranchId ? `branch_${load.clientBranchId}` : (load.clientCnpj || selectedClient?.cnpj || '')}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val.startsWith('branch_')) {
                                  const branchId = val.replace('branch_', '');
                                  const foundBranch = branches.find(b => b.id === branchId);
                                  const branchSalesperson = foundBranch?.salespersonName || selectedClient?.salespersonName || '';
                                  const branchCommission = (foundBranch?.salespersonCommissionPerTon !== undefined && foundBranch?.salespersonCommissionPerTon > 0)
                                    ? foundBranch.salespersonCommissionPerTon
                                    : (selectedClient?.salespersonCommissionPerTon || 0);

                                  setLoad(prev => ({
                                    ...prev,
                                    clientBranchId: branchId,
                                    clientCnpj: foundBranch?.cnpj || '',
                                    ...(branchSalesperson ? {
                                      salespersonName: branchSalesperson,
                                      salespersonCommissionPerTon: branchCommission
                                    } : {})
                                  }));

                                  if (branchSalesperson) {
                                    setShowSalesperson(true);
                                  }
                                } else {
                                  setLoad(prev => ({
                                    ...prev,
                                    clientBranchId: '',
                                    clientCnpj: val || selectedClient?.cnpj || ''
                                  }));
                                }
                              }}
                              className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 focus:border-transparent transition-all shadow-xs font-medium"
                            >
                              {selectedClient && (
                                <option value={selectedClient.cnpj}>
                                  Matriz — CNPJ: {selectedClient.cnpj} {selectedClient.city ? `(${selectedClient.city}/${selectedClient.state})` : ''}
                                </option>
                              )}
                              {branches.map(b => (
                                <option key={b.id} value={`branch_${b.id}`}>
                                  {b.nomeFantasia || b.razaoSocial || 'Filial'} — CNPJ: {b.cnpj} {b.city ? `(${b.city}/${b.state})` : ''}
                                </option>
                              ))}
                            </select>
                          );
                        })()}
                    </div>
                </div>

                {/* Origem e Destino Side-by-Side Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {/* Origem (Cidade e Local) */}
                    <div className="p-3.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50/60 dark:bg-gray-800/40 space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide">Origem (Cidade e Local)</label>
                            <button 
                              type="button" 
                              onClick={() => handleOpenQuickLocationModal('origin')}
                              className="px-2 py-0.5 rounded-md bg-blue-100 hover:bg-blue-200 dark:bg-blue-900/50 text-blue-800 dark:text-blue-300 transition-colors text-xs font-bold flex items-center gap-1 shadow-2xs"
                              title="Cadastrar ou editar dados completos do local (CNPJ/CPF, Telefone, WhatsApp)"
                            >
                                <MapPin className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                                <span>+ Cadastrar Local</span>
                            </button>
                        </div>
                        <div className="space-y-2">
                            <input 
                              name="origin" 
                              value={load.origin} 
                              onChange={handleChange} 
                              placeholder="Cidade de Origem (Ex: São Paulo, SP)" 
                              className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                              required 
                              list="cities-list" 
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input 
                                  name="originLocation" 
                                  value={load.originLocation ?? ''} 
                                  onChange={handleChange} 
                                  placeholder="Local / Fazenda / Galpão" 
                                  list="expedidores-recebedores-datalist"
                                  className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                                />
                                <input 
                                  name="originMapLink" 
                                  value={load.originMapLink ?? ''} 
                                  onChange={handleChange} 
                                  placeholder="Link Google Maps (Opcional)" 
                                  className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-xs text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                                />
                            </div>

                            {/* Informações fiscais/contato do local de origem */}
                            {originLocationData && (
                                <div className="flex items-center justify-between px-2.5 py-1 bg-blue-50/80 dark:bg-blue-950/40 rounded-lg border border-blue-200/80 dark:border-blue-800 text-[11px] text-blue-900 dark:text-blue-200">
                                    <div className="flex items-center gap-1.5 truncate">
                                        <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                        <span className="font-semibold truncate">
                                            {originLocationData.documentNumber ? `${originLocationData.documentType}: ${originLocationData.documentNumber}` : 'Local Cadastrado'}
                                            {originLocationData.phone ? ` • Tel: ${originLocationData.phone}${originLocationData.isWhatsapp ? ' (Whats)' : ''}` : ''}
                                        </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenQuickLocationModal('origin')}
                                      className="text-blue-600 dark:text-blue-400 font-extrabold hover:underline shrink-0 ml-2 flex items-center gap-0.5"
                                    >
                                        <Edit2 className="w-3 h-3" /> Editar
                                    </button>
                                </div>
                            )}

                            {/* Contrato de Origem (Opcional) */}
                            {originContracts.length > 0 && (
                                <div className="pt-1">
                                    <label className="flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 mb-1">
                                        <FileText className="w-3 h-3" />
                                        Contrato de Origem (Opcional — Saldo & Cadência)
                                    </label>
                                    <select
                                      name="originContractId"
                                      value={load.originContractId ?? ''}
                                      onChange={(e) => {
                                        const selectedId = e.target.value;
                                        const found = originContracts.find(c => c.id === selectedId);
                                        setLoad(prev => ({
                                          ...prev,
                                          originContractId: selectedId || undefined,
                                          originLocation: (!prev.originLocation?.trim() && found?.locationName) ? found.locationName : prev.originLocation,
                                        }));
                                      }}
                                      className="w-full py-1.5 px-2.5 border border-amber-300/80 dark:border-amber-700/70 rounded-lg bg-amber-50/40 dark:bg-amber-950/20 text-xs text-gray-900 dark:text-white focus:ring-2 focus:ring-amber-500 outline-none"
                                    >
                                      <option value="">Sem contrato vinculado (Cadastro padrão)</option>
                                      {originContracts.map(c => (
                                        <option key={c.id} value={c.id}>
                                          {c.name} — {c.totalVolume.toLocaleString('pt-BR')} t
                                          {c.hasDailyCadence && c.dailyCadenceValue
                                            ? ` · Cadência: ${c.dailyCadenceValue} ${c.dailyCadenceType === 'tonnage' ? 't/dia' : 'veíc/dia'}`
                                            : ''}
                                        </option>
                                      ))}
                                    </select>
                                </div>
                            )}

                            {/* Controle de CNPJ da Filial Responsável pelo Faturamento */}
                            {billingBranchCheck.requiresSelection && (
                                <div className="p-2.5 rounded-lg border-2 border-amber-400/90 dark:border-amber-500/80 bg-amber-50/90 dark:bg-amber-950/35 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <label
                                          htmlFor="billingBranchKey"
                                          className="flex items-center gap-1.5 text-[11px] font-extrabold text-amber-900 dark:text-amber-300 uppercase tracking-wide"
                                        >
                                            <Landmark className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                            <span>Filial Responsável pelo Faturamento (CNPJ) *</span>
                                        </label>
                                        <span className="px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-900/70 text-[10px] font-bold text-amber-900 dark:text-amber-200 shrink-0">
                                            UF {billingBranchCheck.originUf} sem filial
                                        </span>
                                    </div>
                                    <select
                                      id="billingBranchKey"
                                      name="billingBranchKey"
                                      value={load.billingBranchKey || ''}
                                      onChange={(e) =>
                                        setLoad(prev => ({
                                          ...prev,
                                          billingBranchKey: (e.target.value || undefined) as Cargo['billingBranchKey'],
                                        }))
                                      }
                                      required
                                      className="w-full py-2 px-2.5 border border-amber-400 dark:border-amber-600 rounded-lg bg-white dark:bg-gray-800 text-xs font-bold text-gray-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:border-transparent shadow-xs"
                                    >
                                        <option value="">-- Selecione a Filial / CNPJ emissor (Obrigatório) --</option>
                                        {BILLING_BRANCH_LIST.map(b => (
                                            <option key={b.key} value={b.key}>
                                                {b.selectLabel}
                                            </option>
                                        ))}
                                    </select>
                                    <p className="text-[10.5px] leading-tight text-amber-800/90 dark:text-amber-300/85">
                                        Uso exclusivo para controle fiscal do CNPJ emissor dos documentos. Não altera os responsáveis pelo embarque (Comercial, Agenciador ou Embarcador).
                                    </p>
                                </div>
                            )}

                            {!billingBranchCheck.requiresSelection && billingBranchCheck.autoBranch && (
                                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 text-[11px] text-emerald-800 dark:text-emerald-300">
                                    <Landmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                    <span className="truncate">
                                        CNPJ Emissor (UF {billingBranchCheck.originUf}): <strong>{billingBranchCheck.autoBranch.displayValue}</strong>
                                    </span>
                                </div>
                            )}
                        </div>
                    </div>
                    
                    {/* Destino (Cidade e Local) */}
                    <div className="p-3.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50/60 dark:bg-gray-800/40 space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide">Destino (Cidade e Local)</label>
                            <div className="flex items-center gap-1.5">
                                <button 
                                  type="button" 
                                  onClick={() => handleOpenQuickLocationModal('destination')}
                                  className="px-2 py-0.5 rounded-md bg-blue-100 hover:bg-blue-200 dark:bg-blue-900/50 text-blue-800 dark:text-blue-300 transition-colors text-xs font-bold flex items-center gap-1 shadow-2xs"
                                  title="Cadastrar ou editar dados completos do local (CNPJ/CPF, Telefone, WhatsApp)"
                                >
                                    <MapPin className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                                    <span>+ Cadastrar Local</span>
                                </button>
                                <button 
                                  type="button" 
                                  onClick={() => setHasMultiLeg(prev => !prev)}
                                  className="px-2 py-0.5 rounded-md bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 transition-colors text-xs font-medium flex items-center gap-1"
                                  title="Adicionar mais destinos/pernas"
                                >
                                    <PlusIcon className="w-3 h-3" />
                                    <span>Perna Extra</span>
                                </button>
                            </div>
                        </div>
                        
                        <div className="space-y-2">
                            <input 
                              name="destination" 
                              value={load.destination} 
                              onChange={handleChange} 
                              placeholder="Cidade de Destino" 
                              className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                              required 
                              list="cities-list" 
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input 
                                  name="destinationLocation" 
                                  value={load.destinationLocation ?? ''} 
                                  onChange={handleChange} 
                                  placeholder="Local / Porto / Galpão" 
                                  list="expedidores-recebedores-datalist"
                                  className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                                />
                                <input 
                                  name="destinationMapLink" 
                                  value={load.destinationMapLink ?? ''} 
                                  onChange={handleChange} 
                                  placeholder="Link Google Maps (Opcional)" 
                                  className="w-full py-2 px-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-xs text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                                />
                            </div>

                            {/* Informações fiscais/contato do local de destino */}
                            {destinationLocationData && (
                                <div className="flex items-center justify-between px-2.5 py-1 bg-blue-50/80 dark:bg-blue-950/40 rounded-lg border border-blue-200/80 dark:border-blue-800 text-[11px] text-blue-900 dark:text-blue-200">
                                    <div className="flex items-center gap-1.5 truncate">
                                        <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                        <span className="font-semibold truncate">
                                            {destinationLocationData.documentNumber ? `${destinationLocationData.documentType}: ${destinationLocationData.documentNumber}` : 'Local Cadastrado'}
                                            {destinationLocationData.phone ? ` • Tel: ${destinationLocationData.phone}${destinationLocationData.isWhatsapp ? ' (Whats)' : ''}` : ''}
                                        </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenQuickLocationModal('destination')}
                                      className="text-blue-600 dark:text-blue-400 font-extrabold hover:underline shrink-0 ml-2 flex items-center gap-0.5"
                                    >
                                        <Edit2 className="w-3 h-3" /> Editar
                                    </button>
                                </div>
                            )}

                            {/* Contrato de Destino (Opcional) */}
                            {destinationContracts.length > 0 && (
                                <div className="pt-1">
                                    <label className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mb-1">
                                        <FileText className="w-3 h-3" />
                                        Contrato de Destino (Opcional — Saldo & Cadência)
                                    </label>
                                    <select
                                      name="destinationContractId"
                                      value={load.destinationContractId ?? ''}
                                      onChange={(e) => {
                                        const selectedId = e.target.value;
                                        const found = destinationContracts.find(c => c.id === selectedId);
                                        setLoad(prev => ({
                                          ...prev,
                                          destinationContractId: selectedId || undefined,
                                          destinationLocation: (!prev.destinationLocation?.trim() && found?.locationName) ? found.locationName : prev.destinationLocation,
                                        }));
                                      }}
                                      className="w-full py-1.5 px-2.5 border border-emerald-300/80 dark:border-emerald-700/70 rounded-lg bg-emerald-50/40 dark:bg-emerald-950/20 text-xs text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-500 outline-none"
                                    >
                                      <option value="">Sem contrato vinculado (Cadastro padrão)</option>
                                      {destinationContracts.map(c => (
                                        <option key={c.id} value={c.id}>
                                          {c.name} — {c.totalVolume.toLocaleString('pt-BR')} t
                                          {c.hasDailyCadence && c.dailyCadenceValue
                                            ? ` · Cadência: ${c.dailyCadenceValue} ${c.dailyCadenceType === 'tonnage' ? 't/dia' : 'veíc/dia'}`
                                            : ''}
                                        </option>
                                      ))}
                                    </select>
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Banner de Sugestão Inteligente de Rota */}
                {loadingSuggestion && (
                    <div className="p-3 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40 rounded-xl flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Buscando histórico de cargas e cotações na região (raio de 150km)...</span>
                    </div>
                )}

                {routeSuggestion && (
                    <div className="px-3 py-2.5 rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/90 via-teal-50/60 to-blue-50/40 dark:from-emerald-950/40 dark:via-gray-800 dark:to-teal-950/30 dark:border-emerald-800/60 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                        <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                                <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <span>
                                    {routeSuggestion.source === 'cargo'
                                        ? 'Última Carga Realizada na Região'
                                        : 'Última Cotação Salva na Região'}
                                </span>
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                                    {routeSuggestion.originDistanceKm === 0 && routeSuggestion.destinationDistanceKm === 0
                                        ? 'Rota Exata'
                                        : `Raio até ${Math.max(routeSuggestion.originDistanceKm, routeSuggestion.destinationDistanceKm)}km`}
                                </span>
                            </div>
                            <div className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400 truncate">
                                <History className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                    {routeSuggestion.matchedOrigin} → {routeSuggestion.matchedDestination} • {new Date(routeSuggestion.date).toLocaleDateString('pt-BR')}
                                    {routeSuggestion.clientName ? ` • ${routeSuggestion.clientName}` : ''}
                                </span>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <div className="bg-white/80 dark:bg-gray-800/80 px-2.5 py-1 rounded-lg border border-emerald-100 dark:border-gray-700 flex items-baseline gap-1.5">
                                <span className="text-[10px] text-gray-500 uppercase font-semibold">Empresa</span>
                                <span className="text-sm font-black text-gray-900 dark:text-white">
                                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(routeSuggestion.companyFreightRate)}
                                    <span className="text-[10px] font-normal text-gray-400">/ton</span>
                                </span>
                            </div>
                            <div className="bg-white/80 dark:bg-gray-800/80 px-2.5 py-1 rounded-lg border border-emerald-100 dark:border-gray-700 flex items-baseline gap-1.5">
                                <span className="text-[10px] text-gray-500 uppercase font-semibold">Motorista</span>
                                <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(routeSuggestion.driverFreightRate)}
                                    <span className="text-[10px] font-normal text-gray-400">/ton</span>
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => handleApplyLoadSuggestion(routeSuggestion)}
                                className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap ${
                                    appliedSuggestion
                                        ? 'bg-emerald-700 text-white'
                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }`}
                            >
                                {appliedSuggestion ? (
                                    <>
                                        <Check className="w-3.5 h-3.5" /> Aplicados na Perna 1!
                                    </>
                                ) : (
                                    <>
                                        <Zap className="w-3.5 h-3.5" /> Aplicar Valores
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                )}

                <datalist id="cities-list">
                    {BRAZILIAN_CITIES.map(city => <option key={city} value={city} />)}
                </datalist>

                <datalist id="expedidores-recebedores-datalist">
                    {locationsList.map(loc => (
                      <option key={loc.id} value={loc.name}>
                        {loc.city ? `${loc.name} (${loc.city}${loc.state ? '/' + loc.state : ''})` : loc.name}
                      </option>
                    ))}
                </datalist>

                {/* Produto, Embalagem, Pedido e Volume */}
                <div className="border-t dark:border-gray-700 pt-4">
                    <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200 mb-2.5">Produto, Embalagem, Pedido e Volume</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 mb-3.5">
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                              Produto da Carga
                            </label>
                            <select 
                              name="productId" 
                              value={load.productId} 
                              onChange={handleChange} 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs font-medium" 
                              required
                            >
                                {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                              Tipo de Embalagem (Ex: Granel, Bigbag, Sacos)
                            </label>
                            <input 
                              list="packaging-options-list"
                              name="packaging" 
                              value={load.packaging ?? 'Granel'} 
                              onChange={handleChange} 
                              type="text" 
                              placeholder="Granel, Bigbag, Sacos..."
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs font-medium" 
                            />
                            <datalist id="packaging-options-list">
                                <option value="Granel" />
                                <option value="Bigbag" />
                                <option value="Sacos" />
                                <option value="Granel / Caçamba" />
                                <option value="Fardos" />
                                <option value="Tambores" />
                            </datalist>
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                              Nº do Pedido (Cliente / Embarcador)
                            </label>
                            <input 
                              name="orderNumber" 
                              value={load.orderNumber || ''} 
                              onChange={handleChange} 
                              type="text" 
                              placeholder="Ex: PED-12345, 45009823"
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs font-medium" 
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                        <div>
                            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Volume Total (ton)</label>
                            <input 
                              name="totalVolume" 
                              value={load.totalVolume || ''} 
                              onChange={handleChange} 
                              type="number" 
                              placeholder="Ex: 5000" 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                              step="0.01"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Prazo de Carregamento</label>
                            <input 
                              name="loadingDeadline" 
                              value={load.loadingDeadline || ''} 
                              onChange={handleChange} 
                              type="date" 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Lote TMS (Opcional)</label>
                            <input 
                              name="tmsLoteNumber" 
                              value={load.tmsLoteNumber || ''} 
                              onChange={handleChange} 
                              type="text" 
                              placeholder="Número do Lote TMS"
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs" 
                            />
                        </div>
                    </div>
                </div>

                {/* Observações e Anexos */}
                <div className="border-t dark:border-gray-700 pt-4 space-y-3">
                    <div>
                        <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Observações</label>
                        <textarea
                            name="observations"
                            value={load.observations || ''}
                            onChange={handleChange}
                            placeholder="Adicione qualquer observação relevante sobre a carga..."
                            className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 shadow-xs"
                            rows={2}
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Anexos</label>
                        <div>
                            <input
                                type="file"
                                multiple
                                ref={fileInputRef}
                                onChange={handleFileChange}
                                className="hidden"
                            />
                            <button
                                type="button"
                                onClick={handleAttachmentClick}
                                className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded-lg shadow-xs hover:bg-gray-50 dark:bg-gray-700 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-600 transition-all"
                            >
                                <PaperclipIcon className="w-3.5 h-3.5" />
                                Anexar Arquivos
                            </button>
                        </div>
                        {(load.attachments && load.attachments.length > 0) && (
                            <ul className="mt-2.5 space-y-1">
                                {load.attachments.map((fileName, index) => (
                                    <li key={index} className="flex items-center justify-between text-xs text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-900/50 px-2.5 py-1.5 rounded-lg">
                                        <span>{fileName}</span>
                                        <button type="button" onClick={() => handleRemoveAttachment(fileName)} className="p-1 text-red-500 hover:text-red-700">
                                            <XIcon className="w-3.5 h-3.5" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>

                {/* Disparo Automático de E-mail (Opcional) */}
                <div className="border-t dark:border-gray-700 pt-4">
                    <div className={`rounded-xl border transition-all ${
                        currentAutoEmailConfig.enabled
                            ? 'border-emerald-500/50 bg-emerald-50/40 dark:bg-emerald-950/20'
                            : 'border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/30'
                    }`}>
                        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className={`p-1.5 rounded-lg shrink-0 ${
                                    currentAutoEmailConfig.enabled
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                                }`}>
                                    <Mail className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h3 className="text-xs sm:text-sm font-bold text-gray-800 dark:text-gray-100">
                                            Disparo Automático de E-mail
                                        </h3>
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-gray-200/80 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                                            Opcional
                                        </span>
                                        {currentAutoEmailConfig.enabled && (
                                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700">
                                                {[
                                                    currentAutoEmailConfig.onLoadingRelease?.enabled ? 1 : 0,
                                                    currentAutoEmailConfig.onFiscalRelease?.enabled ? 1 : 0,
                                                ].reduce((a, b) => a + b, 0)}{' '}
                                                regra(s) ativa(s)
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-[11px] text-gray-500 dark:text-gray-400">
                                        Ative para enviar automaticamente Ordem de Carregamento e/ou CT-e, MDF-e e NF-e ao mudar a etapa do embarque.
                                    </p>
                                </div>
                            </div>

                            <label className="inline-flex items-center gap-2 cursor-pointer select-none shrink-0">
                                <span className={`text-xs font-bold ${
                                    currentAutoEmailConfig.enabled
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-gray-500 dark:text-gray-400'
                                }`}>
                                    {currentAutoEmailConfig.enabled ? 'Ativado' : 'Desativado'}
                                </span>
                                <input
                                    type="checkbox"
                                    checked={currentAutoEmailConfig.enabled}
                                    onChange={(e) => handleToggleAutoEmailMaster(e.target.checked)}
                                    className="sr-only"
                                />
                                <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                                    currentAutoEmailConfig.enabled ? 'bg-emerald-600' : 'bg-gray-300 dark:bg-gray-600'
                                }`}>
                                    <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                                        currentAutoEmailConfig.enabled ? 'translate-x-[18px]' : 'translate-x-1'
                                    }`} />
                                </span>
                            </label>
                        </div>

                        {currentAutoEmailConfig.enabled && (
                            <div className="px-3.5 pb-3.5 pt-2 border-t border-emerald-500/20 dark:border-emerald-800/40 grid grid-cols-1 lg:grid-cols-2 gap-3">
                                {/* REGRA 1: Ag. Seguradora -> Ag. Carregamento (Ordem de Carregamento) */}
                                <div className={`rounded-xl border p-3 space-y-2.5 transition-all ${
                                    currentAutoEmailConfig.onLoadingRelease?.enabled
                                        ? 'border-sky-400/60 dark:border-sky-500/50 bg-white dark:bg-gray-800/80 shadow-xs'
                                        : 'border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 opacity-85'
                                }`}>
                                    <div className="flex items-start justify-between gap-2">
                                        <label className="flex items-start gap-2 cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                checked={Boolean(currentAutoEmailConfig.onLoadingRelease?.enabled)}
                                                onChange={(e) => handleToggleAutoEmailRule('onLoadingRelease', e.target.checked)}
                                                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-sky-600 focus:ring-sky-500 cursor-pointer"
                                            />
                                            <div>
                                                <div className="text-xs font-bold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                                    <span>1. Ordem de Carregamento</span>
                                                    <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 text-[10px] font-bold">
                                                        Ag. Seguradora → Ag. Carregamento
                                                    </span>
                                                </div>
                                                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                                                    Envia o PDF da Ordem de Carregamento assim que o embarque sair de <strong>Ag. Seguradora</strong> para <strong>Ag. Carregamento</strong>.
                                                </p>
                                            </div>
                                        </label>
                                    </div>

                                    <div className="space-y-1.5">
                                        <div className="flex items-center gap-1.5">
                                            <input
                                                type="text"
                                                value={loadingEmailInput}
                                                onChange={(e) => setLoadingEmailInput(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleAddAutoEmails('onLoadingRelease', loadingEmailInput);
                                                    }
                                                }}
                                                placeholder="Digite um ou mais e-mails e pressione Enter..."
                                                className="flex-1 py-1.5 px-2.5 text-xs border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-sky-500 outline-none"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => handleAddAutoEmails('onLoadingRelease', loadingEmailInput)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                                            >
                                                <PlusIcon className="w-3.5 h-3.5" />
                                                <span>Adicionar</span>
                                            </button>
                                        </div>

                                        {selectedClientEmailHint && !(currentAutoEmailConfig.onLoadingRelease?.recipients || []).includes(selectedClientEmailHint) && (
                                            <button
                                                type="button"
                                                onClick={() => handleAddAutoEmails('onLoadingRelease', selectedClientEmailHint)}
                                                className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer"
                                            >
                                                <Send className="w-3 h-3" />
                                                <span>+ Usar e-mail do cliente ({selectedClientEmailHint})</span>
                                            </button>
                                        )}

                                        {(currentAutoEmailConfig.onLoadingRelease?.recipients || []).length > 0 ? (
                                            <div className="flex flex-wrap gap-1.5 pt-1">
                                                {(currentAutoEmailConfig.onLoadingRelease?.recipients || []).map((email) => (
                                                    <span
                                                        key={email}
                                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 dark:bg-sky-900/50 text-sky-900 dark:text-sky-200 border border-sky-200 dark:border-sky-700"
                                                    >
                                                        <span>{email}</span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveAutoEmail('onLoadingRelease', email)}
                                                            className="text-sky-600 hover:text-red-500 dark:text-sky-300 dark:hover:text-red-400 cursor-pointer"
                                                            title="Remover e-mail"
                                                        >
                                                            <XIcon className="w-3 h-3" />
                                                        </button>
                                                    </span>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="text-[10px] text-gray-400 dark:text-gray-500 italic">
                                                Nenhum destinatário informado ainda. Separe múltiplos e-mails por vírgula ou Enter.
                                            </p>
                                        )}
                                    </div>
                                </div>

                                {/* REGRA 2: Ag. Fiscal -> Ag. Adiantamento (CT-e, MDF-e e Nota Fiscal) */}
                                <div className={`rounded-xl border p-3 space-y-2.5 transition-all ${
                                    currentAutoEmailConfig.onFiscalRelease?.enabled
                                        ? 'border-indigo-400/60 dark:border-indigo-500/50 bg-white dark:bg-gray-800/80 shadow-xs'
                                        : 'border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 opacity-85'
                                }`}>
                                    <div className="flex items-start justify-between gap-2">
                                        <label className="flex items-start gap-2 cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                checked={Boolean(currentAutoEmailConfig.onFiscalRelease?.enabled)}
                                                onChange={(e) => handleToggleAutoEmailRule('onFiscalRelease', e.target.checked)}
                                                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                            />
                                            <div>
                                                <div className="text-xs font-bold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                                    <span>2. CT-e, MDF-e e Nota Fiscal</span>
                                                    <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                                                        Ag. Fiscal → Ag. Adiantamento
                                                    </span>
                                                </div>
                                                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                                                    Envia os anexos de <strong>CT-e, MDF-e e Nota Fiscal</strong> assim que o embarque sair de <strong>Ag. Fiscal</strong> para <strong>Ag. Adiantamento</strong>.
                                                </p>
                                            </div>
                                        </label>
                                    </div>

                                    <div className="space-y-1.5">
                                        <div className="flex items-center gap-1.5">
                                            <input
                                                type="text"
                                                value={fiscalEmailInput}
                                                onChange={(e) => setFiscalEmailInput(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleAddAutoEmails('onFiscalRelease', fiscalEmailInput);
                                                    }
                                                }}
                                                placeholder="Digite um ou mais e-mails e pressione Enter..."
                                                className="flex-1 py-1.5 px-2.5 text-xs border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 outline-none"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => handleAddAutoEmails('onFiscalRelease', fiscalEmailInput)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                                            >
                                                <PlusIcon className="w-3.5 h-3.5" />
                                                <span>Adicionar</span>
                                            </button>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-3">
                                            {(currentAutoEmailConfig.onLoadingRelease?.recipients || []).length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={handleCopyRule1EmailsToRule2}
                                                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                                                >
                                                    <Copy className="w-3 h-3" />
                                                    <span>Copiar e-mails da Regra 1</span>
                                                </button>
                                            )}
                                            {selectedClientEmailHint && !(currentAutoEmailConfig.onFiscalRelease?.recipients || []).includes(selectedClientEmailHint) && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleAddAutoEmails('onFiscalRelease', selectedClientEmailHint)}
                                                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                                                >
                                                    <Send className="w-3 h-3" />
                                                    <span>+ Usar e-mail do cliente ({selectedClientEmailHint})</span>
                                                </button>
                                            )}
                                        </div>

                                        {(currentAutoEmailConfig.onFiscalRelease?.recipients || []).length > 0 ? (
                                            <div className="flex flex-wrap gap-1.5 pt-1">
                                                {(currentAutoEmailConfig.onFiscalRelease?.recipients || []).map((email) => (
                                                    <span
                                                        key={email}
                                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-100 dark:bg-indigo-900/50 text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700"
                                                    >
                                                        <span>{email}</span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveAutoEmail('onFiscalRelease', email)}
                                                            className="text-indigo-600 hover:text-red-500 dark:text-indigo-300 dark:hover:text-red-400 cursor-pointer"
                                                            title="Remover e-mail"
                                                        >
                                                            <XIcon className="w-3 h-3" />
                                                        </button>
                                                    </span>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="text-[10px] text-gray-400 dark:text-gray-500 italic">
                                                Nenhum destinatário informado ainda. Separe múltiplos e-mails por vírgula ou Enter.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
          )}

          {/* STEP 2: Programação Diária */}
          {step === 2 && (
             <div className="space-y-3">
                 {/* Timeline Addition Card */}
                 <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900/40 shadow-xs space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                       <div ref={scheduleCalendarRef} className="relative">
                         <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Datas</label>
                         <button
                           type="button"
                           onClick={() => setIsScheduleCalendarOpen(prev => !prev)}
                           className={`py-2 px-3 w-full border rounded-lg bg-white dark:bg-gray-700 text-sm text-left flex items-center justify-between gap-2 transition-all ${
                             isScheduleCalendarOpen
                               ? 'border-emerald-500 ring-2 ring-emerald-500/30 text-gray-900 dark:text-white'
                               : 'border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white hover:border-emerald-500/70'
                           }`}
                         >
                           <div className="flex items-center gap-2 min-w-0">
                             <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                             <span className={`truncate ${selectedScheduleDates.length === 0 ? 'text-gray-400 dark:text-gray-400' : 'font-semibold text-gray-900 dark:text-white'}`}>
                               {selectedScheduleDates.length === 0
                                 ? 'Clique para selecionar as datas...'
                                 : selectedScheduleDates.length === 1
                                   ? new Date(selectedScheduleDates[0] + 'T00:00:00').toLocaleDateString('pt-BR')
                                   : `${selectedScheduleDates.length} datas selecionadas (${selectedScheduleDates.slice(0, 2).map(d => {
                                       const [, m, day] = d.split('-');
                                       return `${day}/${m}`;
                                     }).join(', ')}${selectedScheduleDates.length > 2 ? '...' : ''})`}
                             </span>
                           </div>
                           {selectedScheduleDates.length > 0 && (
                             <span
                               role="button"
                               tabIndex={0}
                               onClick={(e) => {
                                 e.stopPropagation();
                                 setSelectedScheduleDates([]);
                                 setLastClickedScheduleDate(null);
                               }}
                               onKeyDown={(e) => {
                                 if (e.key === 'Enter' || e.key === ' ') {
                                   e.preventDefault();
                                   e.stopPropagation();
                                   setSelectedScheduleDates([]);
                                   setLastClickedScheduleDate(null);
                                 }
                               }}
                               title="Limpar datas selecionadas"
                               className="p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-400 hover:text-gray-700 dark:hover:text-white shrink-0"
                             >
                               <XIcon className="w-3.5 h-3.5" />
                             </span>
                           )}
                         </button>

                         {/* Popover do Calendário Multi-Seleção */}
                         {isScheduleCalendarOpen && (
                           <div className="absolute left-0 top-full mt-1.5 z-40 w-[330px] sm:w-[360px] p-3.5 rounded-xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 shadow-2xl space-y-3 animate-fade-in">
                             {/* Cabeçalho Mês/Ano */}
                             <div className="flex items-center justify-between gap-2">
                               <button
                                 type="button"
                                 onClick={() => handleNavigateCalendarMonth(-1)}
                                 className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200"
                                 title="Mês anterior"
                               >
                                 <ChevronLeft className="w-4 h-4" />
                               </button>
                               <div className="flex items-center gap-2">
                                 <span className="text-sm font-bold text-gray-900 dark:text-white">
                                   {CALENDAR_MONTHS_PT[calendarViewDate.month]} {calendarViewDate.year}
                                 </span>
                                 <button
                                   type="button"
                                   onClick={() => {
                                     const now = new Date();
                                     setCalendarViewDate({ year: now.getFullYear(), month: now.getMonth() });
                                   }}
                                   className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 hover:text-emerald-700 dark:hover:text-emerald-300"
                                 >
                                   Hoje
                                 </button>
                               </div>
                               <button
                                 type="button"
                                 onClick={() => handleNavigateCalendarMonth(1)}
                                 className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200"
                                 title="Próximo mês"
                               >
                                 <ChevronRight className="w-4 h-4" />
                               </button>
                             </div>

                             {/* Dias da Semana */}
                             <div className="grid grid-cols-7 gap-1 text-center">
                               {CALENDAR_WEEKDAYS_PT.map(wd => (
                                 <div key={wd} className="text-[11px] font-bold text-gray-400 dark:text-gray-400 py-1 uppercase">
                                   {wd}
                                 </div>
                               ))}
                             </div>

                             {/* Grade de Dias */}
                             <div className="grid grid-cols-7 gap-1">
                               {scheduleCalendarCells.map((cell, idx) => {
                                 if (!cell) {
                                   return <div key={`empty-${idx}`} className="h-9" />;
                                 }
                                 const now = new Date();
                                 const todayStr = formatCalendarYMD(now.getFullYear(), now.getMonth(), now.getDate());
                                 const isSelected = selectedScheduleDates.includes(cell.dateStr);
                                 const existingEntry = existingScheduleMap.get(cell.dateStr);
                                 const isToday = cell.dateStr === todayStr;

                                 return (
                                   <button
                                     key={cell.dateStr}
                                     type="button"
                                     onClick={(e) => handleToggleScheduleDate(cell.dateStr, e.shiftKey)}
                                     title={
                                       existingEntry
                                         ? `Já na timeline: ${existingEntry.type} (${(existingEntry.tonnage || 0).toLocaleString('pt-BR')} ton)`
                                         : isSelected
                                           ? 'Clique para desmarcar'
                                           : 'Clique para selecionar (Shift+Clique para intervalo)'
                                     }
                                     className={`relative h-9 rounded-lg text-xs font-bold flex flex-col items-center justify-center transition-all select-none ${
                                       isSelected
                                         ? 'bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-400/50 hover:bg-emerald-700'
                                         : existingEntry
                                           ? 'bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 border border-sky-300/70 dark:border-sky-700/70 cursor-not-allowed opacity-85'
                                           : isToday
                                             ? 'bg-gray-100 dark:bg-gray-700/80 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/60 hover:bg-emerald-50 dark:hover:bg-emerald-900/40'
                                             : 'text-gray-800 dark:text-gray-200 hover:bg-emerald-50 dark:hover:bg-emerald-900/40'
                                     }`}
                                   >
                                     <span>{cell.day}</span>
                                     {existingEntry && (
                                       <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400 absolute bottom-1" />
                                     )}
                                   </button>
                                 );
                               })}
                             </div>

                             {/* Legenda + Dica */}
                             <div className="flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400 pt-1 border-t border-gray-100 dark:border-gray-700">
                               <div className="flex items-center gap-3">
                                 <span className="flex items-center gap-1">
                                   <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" /> Selecionada
                                 </span>
                                 <span className="flex items-center gap-1">
                                   <span className="w-2.5 h-2.5 rounded-sm bg-sky-500/30 border border-sky-500 inline-block" /> Na timeline
                                 </span>
                               </div>
                               <span className="hidden sm:inline opacity-80">Shift+Clique: intervalo</span>
                             </div>

                             {/* Ações Rápidas */}
                             <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-100 dark:border-gray-700">
                               <div className="flex items-center gap-1.5">
                                 <button
                                   type="button"
                                   onClick={handleSelectMonthWeekdays}
                                   className="px-2 py-1 text-[11px] font-semibold rounded-md border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                                 >
                                   Seg–Sex do mês
                                 </button>
                                 {selectedScheduleDates.length > 0 && (
                                   <button
                                     type="button"
                                     onClick={() => {
                                       setSelectedScheduleDates([]);
                                       setLastClickedScheduleDate(null);
                                     }}
                                     className="px-2 py-1 text-[11px] font-semibold rounded-md border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                                   >
                                     Limpar
                                   </button>
                                 )}
                               </div>
                               <button
                                 type="button"
                                 onClick={() => setIsScheduleCalendarOpen(false)}
                                 className="px-3 py-1 text-xs font-bold rounded-md bg-[#0F5132] hover:bg-[#0B3C21] text-white"
                               >
                                 Concluir ({selectedScheduleDates.length})
                               </button>
                             </div>
                           </div>
                         )}
                       </div>
                       <div>
                         <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Tipo de Demanda</label>
                         <select 
                           value={newScheduleType} 
                           onChange={(e) => setNewScheduleType(e.target.value as DailyScheduleType)} 
                           className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                         >
                           {Object.values(DailyScheduleType).map(type => <option key={type} value={type}>{type}</option>)}
                         </select>
                       </div>
                       <div>
                         <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Toneladas</label>
                         <input 
                           type="number" 
                           value={newScheduleTonnage || ''} 
                           onChange={(e) => setNewScheduleTonnage(parseFloat(e.target.value) || undefined)} 
                           placeholder="Toneladas" 
                           className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white" 
                           step="0.01" 
                           min="0.01"
                         />
                       </div>
                    </div>

                    {selectedScheduleDates.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {selectedScheduleDates.map(dateStr => (
                          <span
                            key={dateStr}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-700"
                          >
                            {new Date(dateStr + 'T00:00:00').toLocaleDateString('pt-BR')}
                            <button
                              type="button"
                              onClick={() => handleToggleScheduleDate(dateStr)}
                              className="hover:text-red-600 dark:hover:text-red-400"
                              title="Remover data"
                            >
                              <XIcon className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <button 
                      type="button" 
                      onClick={handleAddSchedule} 
                      className="w-full py-2.5 bg-[#0F5132] hover:bg-[#0B3C21] text-white font-bold rounded-lg shadow-sm transition-all text-sm tracking-wide"
                    >
                      {selectedScheduleDates.length > 0
                        ? `Adicionar ${selectedScheduleDates.length} ${selectedScheduleDates.length === 1 ? 'data' : 'datas'} à Timeline`
                        : 'Adicionar à Timeline'}
                    </button>
                 </div>

                 {/* Checkbox Exige Agendamento */}
                 <div className="space-y-3 pt-1">
                    <label className="flex items-center space-x-2.5 cursor-pointer select-none">
                      <input 
                        type="checkbox" 
                        name="requiresScheduling" 
                        checked={load.requiresScheduling} 
                        onChange={handleChange} 
                        className="h-4 w-4 rounded border-gray-300 text-emerald-700 focus:ring-emerald-600" 
                      />
                      <span className="text-sm font-bold text-gray-800 dark:text-gray-200">Exige Agendamento</span>
                    </label>

                    {load.requiresScheduling && (
                      <div className="p-3.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900/40 shadow-xs space-y-2.5">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">Link do Sistema Externo</label>
                            <input 
                              name="schedulingSystemUrl" 
                              value={load.schedulingSystemUrl || ''} 
                              onChange={handleChange} 
                              placeholder="https://..." 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">Usuário</label>
                            <input 
                              name="schedulingUser" 
                              value={load.schedulingUser || ''} 
                              onChange={handleChange} 
                              placeholder="Login do sistema" 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">Senha</label>
                            <input 
                              name="schedulingPassword" 
                              type="password"
                              value={load.schedulingPassword || ''} 
                              onChange={handleChange} 
                              placeholder="Senha" 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                 </div>

                 {/* Timeline List */}
                 <div>
                    <div className="flex justify-between items-center mb-2">
                        <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200">Timeline de Programação</h3>
                        {(load.dailySchedule || []).length > 0 && (
                            <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/50 px-2.5 py-0.5 rounded-full">
                                {(load.dailySchedule || []).length} dia(s) — {((load.dailySchedule || []).reduce((s, e) => s + (e.tonnage || 0), 0)).toLocaleString('pt-BR')} ton total
                            </span>
                        )}
                    </div>
                    <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-2">
                        {(load.dailySchedule || []).length > 0 ? (
                            (load.dailySchedule || []).map(entry => (
                                <div key={entry.date} className="flex justify-between items-center p-2.5 border border-gray-200 rounded-lg dark:border-gray-700 bg-white dark:bg-gray-800 shadow-xs">
                                    <div className="flex items-center gap-3">
                                        <p className="font-bold text-gray-800 dark:text-gray-200 text-xs w-24">{new Date(entry.date + 'T00:00:00').toLocaleDateString('pt-BR')}</p>
                                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">{entry.type}</span>
                                        <span className="text-xs font-bold text-gray-900 dark:text-white">{(entry.tonnage || 0).toLocaleString('pt-BR')} ton</span>
                                    </div>
                                    <button type="button" onClick={() => handleRemoveSchedule(entry.date)} className="p-1 text-red-500 hover:text-red-700"><XIcon className="w-3.5 h-3.5"/></button>
                                </div>
                            ))
                        ) : (
                            <p className="text-center text-xs text-gray-400 dark:text-gray-500 py-4">Nenhuma programação diária definida.</p>
                        )}
                    </div>
                 </div>

                 {/* Visibilidade da Carga por Usuário - LIST VIEW */}
                 <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900/40 shadow-xs space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 dark:border-gray-800 pb-2.5">
                        <div>
                            <div className="flex items-center gap-2">
                                <Users className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                                <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200">
                                    Visibilidade da Carga (Usuários Permitidos)
                                </h3>
                            </div>
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                                Marque os usuários internos que têm permissão para visualizar e gerenciar esta carga.
                            </p>
                        </div>
                        <div className="flex items-center gap-2 self-start sm:self-auto">
                            <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-700 shadow-2xs">
                                {(load.allowedUserIds || []).filter(id => internalUsers.some(u => u.id === id)).length} / {internalUsers.length} com acesso
                            </span>
                        </div>
                    </div>

                    {/* Barra de Busca e Ações em Massa */}
                    <div className="flex flex-col sm:flex-row items-center gap-2">
                        <div className="relative flex-1 w-full">
                            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                            <input
                                type="text"
                                value={userSearchTerm}
                                onChange={(e) => setUserSearchTerm(e.target.value)}
                                placeholder="Buscar por nome ou perfil..."
                                className="w-full pl-8 pr-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-xs text-gray-900 dark:text-white focus:ring-2 focus:ring-emerald-600 outline-none"
                            />
                        </div>
                        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                            <button
                                type="button"
                                onClick={handleSelectAllUsers}
                                className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg transition-colors border border-emerald-200 dark:border-emerald-800"
                            >
                                Marcar Todos
                            </button>
                            <button
                                type="button"
                                onClick={handleDeselectAllUsers}
                                className="px-2.5 py-1.5 text-xs font-semibold text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors border border-gray-200 dark:border-gray-700"
                            >
                                Limpar
                            </button>
                        </div>
                    </div>

                    {/* Tabela / Lista em Linhas */}
                    <div className="max-h-[380px] overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-xl divide-y divide-gray-100 dark:divide-gray-800 bg-gray-50/50 dark:bg-gray-900/30">
                        {filteredInternalUsers.length > 0 ? (
                            filteredInternalUsers.map((u) => {
                                const isAllowed = (load.allowedUserIds || []).includes(u.id);
                                return (
                                    <div
                                        key={u.id}
                                        onClick={() => toggleUserAccess(u.id)}
                                        className={`flex items-center justify-between p-2.5 cursor-pointer select-none transition-colors ${
                                            isAllowed 
                                                ? 'bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/40' 
                                                : 'hover:bg-gray-100 dark:hover:bg-gray-800/60'
                                        }`}
                                    >
                                        <div className="flex items-center gap-3 min-w-0 pr-2">
                                            <input
                                                type="checkbox"
                                                checked={isAllowed}
                                                onChange={() => {}} 
                                                className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600 cursor-pointer flex-shrink-0"
                                            />
                                            <span className={`text-xs font-bold truncate ${isAllowed ? 'text-emerald-950 dark:text-emerald-100' : 'text-gray-600 dark:text-gray-400'}`}>
                                                {u.name}
                                            </span>
                                        </div>
                                        <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full flex-shrink-0 border ${
                                            isAllowed 
                                                ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200 border-emerald-200 dark:border-emerald-700' 
                                                : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400 border-gray-200 dark:border-gray-700'
                                        }`}>
                                            {u.profile}
                                        </span>
                                    </div>
                                );
                            })
                        ) : (
                            <p className="text-center text-xs text-gray-400 dark:text-gray-500 py-4">
                                Nenhum usuário encontrado para a busca "{userSearchTerm}".
                            </p>
                        )}
                    </div>
                 </div>
             </div>
          )}

          {/* STEP 3: Valores e Regras */}
          {step === 3 && (
            <div className="space-y-3">
                
                {/* Banner de Sugestão Inteligente de Rota */}
                {loadingSuggestion && (
                    <div className="px-3 py-2 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40 rounded-xl flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Consultando histórico de cargas e cotações na região (raio de 150km)...</span>
                    </div>
                )}

                {routeSuggestion && (
                    <div className="px-3 py-2.5 rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/90 via-teal-50/60 to-blue-50/40 dark:from-emerald-950/40 dark:via-gray-800 dark:to-teal-950/30 dark:border-emerald-800/60 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                        <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                                <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <span>
                                    Sugestão: {routeSuggestion.source === 'cargo' ? 'Última Carga na Região' : 'Última Cotação na Região'}
                                </span>
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                                    {routeSuggestion.originDistanceKm === 0 && routeSuggestion.destinationDistanceKm === 0
                                        ? 'Rota Exata'
                                        : `Raio até ${Math.max(routeSuggestion.originDistanceKm, routeSuggestion.destinationDistanceKm)}km`}
                                </span>
                            </div>
                            <div className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400 truncate">
                                <History className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                    {routeSuggestion.matchedOrigin} → {routeSuggestion.matchedDestination} • {new Date(routeSuggestion.date).toLocaleDateString('pt-BR')}
                                    {routeSuggestion.clientName ? ` • ${routeSuggestion.clientName}` : ''}
                                </span>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <div className="bg-white/80 dark:bg-gray-800/80 px-2.5 py-1 rounded-lg border border-emerald-100 dark:border-gray-700 flex items-baseline gap-1.5">
                                <span className="text-[10px] text-gray-500 uppercase font-semibold">Empresa</span>
                                <span className="text-sm font-black text-gray-900 dark:text-white">
                                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(routeSuggestion.companyFreightRate)}
                                    <span className="text-[10px] font-normal text-gray-400">/ton</span>
                                </span>
                            </div>
                            <div className="bg-white/80 dark:bg-gray-800/80 px-2.5 py-1 rounded-lg border border-emerald-100 dark:border-gray-700 flex items-baseline gap-1.5">
                                <span className="text-[10px] text-gray-500 uppercase font-semibold">Motorista</span>
                                <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(routeSuggestion.driverFreightRate)}
                                    <span className="text-[10px] font-normal text-gray-400">/ton</span>
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => handleApplyLoadSuggestion(routeSuggestion)}
                                className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap ${
                                    appliedSuggestion
                                        ? 'bg-emerald-700 text-white'
                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }`}
                            >
                                {appliedSuggestion ? (
                                    <>
                                        <Check className="w-3.5 h-3.5" /> Aplicados na Perna 1!
                                    </>
                                ) : (
                                    <>
                                        <Zap className="w-3.5 h-3.5" /> Preencher Automaticamente
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                )}

                {/* Campo Obrigatório: Carga de Exportação */}
                <div className={`px-3.5 py-2.5 rounded-xl border transition-all ${
                    load.isExport === undefined 
                        ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 shadow-sm' 
                        : load.isExport 
                            ? 'bg-blue-50/70 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800' 
                            : 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                }`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-0.5">
                            <label className="text-xs font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                                <Globe2 className={`h-4 w-4 ${load.isExport ? 'text-blue-600' : 'text-emerald-600'}`} />
                                <span>Operação: A carga é destinada à exportação?</span>
                                <span className="text-red-500 font-bold">*</span>
                            </label>
                            <p className="text-[11px] text-gray-500 dark:text-gray-400">
                                {load.isExport === undefined ? (
                                    <span className="text-amber-700 dark:text-amber-400 font-semibold">⚠️ Seleção obrigatória: informe se a carga é Exportação ou Mercado Interno.</span>
                                ) : load.isExport ? (
                                    <span className="text-blue-700 dark:text-blue-300 font-medium">✓ Carga classificada como <strong>Exportação</strong>.</span>
                                ) : (
                                    <span className="text-emerald-700 dark:text-emerald-300 font-medium">✓ Carga classificada como <strong>Mercado Interno (Nacional)</strong>.</span>
                                )}
                            </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => setLoad(prev => ({ ...prev, isExport: false }))}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 border shadow-2xs ${
                                    load.isExport === false
                                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-emerald-500/20 ring-2 ring-emerald-400/40'
                                        : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700'
                                }`}
                            >
                                <Check className={`w-3.5 h-3.5 ${load.isExport === false ? 'opacity-100' : 'opacity-0'}`} />
                                <span>Não (Mercado Interno)</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setLoad(prev => ({ ...prev, isExport: true }))}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 border shadow-2xs ${
                                    load.isExport === true
                                        ? 'bg-blue-600 text-white border-blue-600 shadow-blue-500/20 ring-2 ring-blue-400/40'
                                        : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700'
                                }`}
                            >
                                <Check className={`w-3.5 h-3.5 ${load.isExport === true ? 'opacity-100' : 'opacity-0'}`} />
                                <span>Sim (Exportação)</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Tipo de Cálculo de Frete */}
                <div className="p-2.5 bg-gray-50 dark:bg-gray-900/40 rounded-xl border border-gray-200 dark:border-gray-700">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide">
                                Tipo de Valor de Frete
                            </label>
                            <span className="text-[11px] text-gray-500 dark:text-gray-400">
                                {load.freightCalculationType === FreightCalculationType.Fixed 
                                    ? 'Valor total fixo por viagem (independente do peso)' 
                                    : load.freightCalculationType === FreightCalculationType.PerTonPlusIcms 
                                        ? 'Frete Empresa = (R$/ton × Peso) + ICMS (R$) | Motorista = R$/ton' 
                                        : 'Frete calculado por tonelada carregada (R$/ton)'}
                            </span>
                        </div>
                        <div className="flex items-center gap-1.5 bg-gray-200/70 dark:bg-gray-800 p-1 rounded-lg self-start sm:self-auto">
                            <button
                                type="button"
                                onClick={() => setLoad(prev => ({ ...prev, freightCalculationType: FreightCalculationType.PerTon }))}
                                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                                    (load.freightCalculationType || FreightCalculationType.PerTon) === FreightCalculationType.PerTon
                                        ? 'bg-emerald-600 text-white shadow-xs'
                                        : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
                                }`}
                            >
                                <Check className={`w-3 h-3 ${(load.freightCalculationType || FreightCalculationType.PerTon) === FreightCalculationType.PerTon ? 'opacity-100' : 'opacity-0'}`} />
                                <span>Por Tonelada</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setLoad(prev => ({ ...prev, freightCalculationType: FreightCalculationType.Fixed }))}
                                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                                    load.freightCalculationType === FreightCalculationType.Fixed
                                        ? 'bg-emerald-600 text-white shadow-xs'
                                        : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
                                }`}
                            >
                                <Check className={`w-3 h-3 ${load.freightCalculationType === FreightCalculationType.Fixed ? 'opacity-100' : 'opacity-0'}`} />
                                <span>Frete Fechado</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setLoad(prev => ({ ...prev, freightCalculationType: FreightCalculationType.PerTonPlusIcms }))}
                                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                                    load.freightCalculationType === FreightCalculationType.PerTonPlusIcms
                                        ? 'bg-emerald-600 text-white shadow-xs'
                                        : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
                                }`}
                            >
                                <Check className={`w-3 h-3 ${load.freightCalculationType === FreightCalculationType.PerTonPlusIcms ? 'opacity-100' : 'opacity-0'}`} />
                                <span>VLR P/ton + ICMS</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Header & Legs */}
                <div>
                    <div className="flex justify-between items-center mb-2">
                        <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                            {load.freightCalculationType === FreightCalculationType.Fixed ? 'Valores de Frete (Fixo)' : load.freightCalculationType === FreightCalculationType.PerTonPlusIcms ? 'Valores de Frete (P/ton + ICMS)' : 'Valores de Frete (por Tonelada)'}
                        </h3>
                        <button 
                          type="button" 
                          onClick={() => setHasMultiLeg(prev => !prev)} 
                          className="flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400"
                        >
                            {hasMultiLeg ? (<><XIcon className="h-3.5 w-3.5" /><span>Remover Perna</span></>) : (<><PlusIcon className="h-3.5 w-3.5" /><span>Adicionar Perna</span></>)}
                        </button>
                    </div>

                    <p className="text-xs font-bold text-gray-600 dark:text-gray-300 mb-2">
                      Destino: {load.destination || 'Cidade de Destino'}
                    </p>

                    {/* Leg 1 */}
                    <div className="p-3.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900/40 shadow-xs space-y-2.5">
                        <div className="flex justify-between items-center border-b border-gray-100 dark:border-gray-800 pb-1.5">
                            <h4 className="font-bold text-xs text-gray-800 dark:text-gray-200 uppercase tracking-wide">Perna 1</h4>
                            {load.freightCalculationType !== FreightCalculationType.PerTonPlusIcms && (
                                <label className="flex items-center space-x-1.5 cursor-pointer">
                                    <input 
                                      type="checkbox" 
                                      checked={leg1.hasIcms} 
                                      onChange={(e) => handleLegChange(0, 'hasIcms', e.target.checked)} 
                                      className="h-3.5 w-3.5 rounded border-gray-300 text-emerald-700 focus:ring-emerald-600" 
                                    />
                                    <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">Incide ICMS (%)</span>
                                </label>
                            )}
                        </div>
                        
                        <div className={`grid grid-cols-1 sm:grid-cols-2 ${(leg1.hasIcms || load.freightCalculationType === FreightCalculationType.PerTonPlusIcms) ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-2.5`}>
                            {/* Frete Empresa */}
                            <div className="space-y-1">
                                <div className="flex justify-between items-center">
                                    <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-400">
                                        {load.freightCalculationType === FreightCalculationType.Fixed 
                                            ? 'Frete Empresa Fixo (R$)' 
                                            : load.freightCalculationType === FreightCalculationType.PerTonPlusIcms 
                                                ? 'Frete Empresa (R$/ton)' 
                                                : 'Frete Empresa (R$/ton)'}
                                    </label>
                                    <label className="flex items-center space-x-1 cursor-pointer select-none" title="Indica que além do frete incide pedágio">
                                        <input 
                                          type="checkbox" 
                                          checked={leg1.companyFreightHasToll || false} 
                                          onChange={(e) => handleLegChange(0, 'companyFreightHasToll', e.target.checked)} 
                                          className="h-3 w-3 rounded border-gray-300 text-emerald-700 focus:ring-emerald-600" 
                                        />
                                        <span className="text-[10px] font-bold text-gray-600 dark:text-gray-300">+ Pedágio</span>
                                    </label>
                                </div>
                                <input 
                                  value={leg1.companyFreightValuePerTon || ''} 
                                  onChange={(e) => handleLegChange(0, 'companyFreightValuePerTon', e.target.value)} 
                                  type="number" 
                                  placeholder={load.freightCalculationType === FreightCalculationType.Fixed ? "Ex: 4000" : "Ex: 100"} 
                                  className="py-1.5 px-2.5 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white font-bold text-sm focus:ring-2 focus:ring-emerald-600 shadow-2xs" 
                                  step="0.01"
                                />
                            </div>

                            {/* ICMS (%) */}
                            {(load.freightCalculationType === FreightCalculationType.PerTonPlusIcms || leg1.hasIcms) && (
                                <div className="space-y-1">
                                    <div className="flex justify-between items-center">
                                        <label className={`block text-[11px] font-semibold ${load.freightCalculationType === FreightCalculationType.PerTonPlusIcms ? 'text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wide' : 'text-gray-600 dark:text-gray-400'}`}>
                                            ICMS (%)
                                        </label>
                                        {load.freightCalculationType === FreightCalculationType.PerTonPlusIcms && (leg1.companyFreightValuePerTon || 0) > 0 && (leg1.icmsPercentage || 0) > 0 ? (
                                            <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                                                +{((leg1.companyFreightValuePerTon || 0) * ((leg1.icmsPercentage || 0) / 100)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/t
                                            </span>
                                        ) : null}
                                    </div>
                                    <input 
                                      value={leg1.icmsPercentage || ''} 
                                      onChange={(e) => handleLegChange(0, 'icmsPercentage', e.target.value)} 
                                      type="number" 
                                      placeholder="Ex: 12" 
                                      className={`py-1.5 px-2.5 w-full border ${load.freightCalculationType === FreightCalculationType.PerTonPlusIcms ? 'border-2 border-blue-400 dark:border-blue-500 font-bold' : 'border-gray-300 dark:border-gray-600'} rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white shadow-2xs`} 
                                      step="0.01"
                                    />
                                </div>
                            )}

                            {/* Frete Motorista PJ */}
                            <div className="space-y-1">
                                <div className="flex justify-between items-center">
                                    <label className="block text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wide">
                                        {load.freightCalculationType === FreightCalculationType.Fixed 
                                            ? 'Frete Motorista PJ Fixo (R$)' 
                                            : 'Frete Motorista PJ (R$/ton)'}
                                    </label>
                                    <label className="flex items-center space-x-1 cursor-pointer select-none" title="Indica que além do frete incide pedágio">
                                        <input 
                                          type="checkbox" 
                                          checked={leg1.driverFreightHasToll || false} 
                                          onChange={(e) => handleLegChange(0, 'driverFreightHasToll', e.target.checked)} 
                                          className="h-3 w-3 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500" 
                                        />
                                        <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">+ Pedágio</span>
                                    </label>
                                </div>
                                <input 
                                  value={leg1.driverFreightValuePerTon || ''} 
                                  onChange={(e) => handleLegChange(0, 'driverFreightValuePerTon', e.target.value)} 
                                  type="number" 
                                  placeholder={load.freightCalculationType === FreightCalculationType.Fixed ? "Ex: 3200" : "Ex: 80"} 
                                  className="py-1.5 px-2.5 w-full border-2 border-emerald-400 dark:border-emerald-500 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white font-bold text-sm focus:ring-2 focus:ring-emerald-500 shadow-2xs" 
                                  step="0.01"
                                />
                            </div>

                            {/* Frete Motorista PF */}
                            <div className="space-y-1">
                                <div className="flex justify-between items-center">
                                    <label className="block text-[11px] font-bold text-orange-600 dark:text-orange-400 uppercase tracking-wide">
                                        {load.freightCalculationType === FreightCalculationType.Fixed 
                                            ? 'Frete Motorista PF Fixo (R$)' 
                                            : 'Frete Motorista PF (R$/ton)'}
                                    </label>
                                    <div className="flex items-center space-x-1.5">
                                        <label className="flex items-center space-x-1 cursor-pointer select-none" title="Indica que além do frete incide pedágio">
                                            <input 
                                              type="checkbox" 
                                              disabled={leg1.disablePfFreight} 
                                              checked={leg1.driverFreightPfHasToll || false} 
                                              onChange={(e) => handleLegChange(0, 'driverFreightPfHasToll', e.target.checked)} 
                                              className="h-3 w-3 rounded border-gray-300 text-orange-600 focus:ring-orange-500" 
                                            />
                                            <span className="text-[10px] font-bold text-orange-600 dark:text-orange-400">+ Ped</span>
                                        </label>
                                        <label className="flex items-center space-x-1 cursor-pointer select-none">
                                            <input 
                                              type="checkbox" 
                                              checked={leg1.disablePfFreight || false} 
                                              onChange={(e) => handleLegChange(0, 'disablePfFreight', e.target.checked)} 
                                              className="h-3 w-3 rounded border-gray-300 text-orange-600 focus:ring-orange-500" 
                                            />
                                            <span className="text-[10px] text-gray-500 dark:text-gray-400">Off</span>
                                        </label>
                                    </div>
                                </div>
                                <input 
                                  value={leg1.disablePfFreight ? '' : (leg1.driverFreightValuePerTonPf ?? (leg1.driverFreightValuePerTon || ''))} 
                                  onChange={(e) => handleLegChange(0, 'driverFreightValuePerTonPf', e.target.value)} 
                                  type="number" 
                                  disabled={leg1.disablePfFreight} 
                                  placeholder={load.freightCalculationType === FreightCalculationType.Fixed ? "Ex: 3200" : "Ex: 80"} 
                                  className={`py-1.5 px-2.5 w-full border-2 border-orange-300 dark:border-orange-500/70 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white font-bold text-sm focus:ring-2 focus:ring-orange-500 shadow-2xs ${leg1.disablePfFreight ? 'bg-gray-100 dark:bg-gray-900 opacity-50 cursor-not-allowed' : ''}`} 
                                  step="0.01"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Leg 2 if active */}
                    {hasMultiLeg && (
                        <div className="mt-2.5 p-3.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900/40 shadow-xs space-y-2.5">
                            <div className="flex justify-between items-center border-b border-gray-100 dark:border-gray-800 pb-1.5">
                                <h4 className="font-bold text-xs text-gray-800 dark:text-gray-200 uppercase tracking-wide">Perna 2</h4>
                                {load.freightCalculationType !== FreightCalculationType.PerTonPlusIcms && (
                                    <label className="flex items-center space-x-1.5 cursor-pointer">
                                        <input 
                                          type="checkbox" 
                                          checked={leg2.hasIcms} 
                                          onChange={(e) => handleLegChange(1, 'hasIcms', e.target.checked)} 
                                          className="h-3.5 w-3.5 rounded border-gray-300 text-emerald-700 focus:ring-emerald-600" 
                                        />
                                        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">Incide ICMS (%)</span>
                                    </label>
                                )}
                            </div>
                            
                            <div className={`grid grid-cols-1 sm:grid-cols-2 ${(leg2.hasIcms || load.freightCalculationType === FreightCalculationType.PerTonPlusIcms) ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-2.5`}>
                                <div className="space-y-1">
                                    <div className="flex justify-between items-center">
                                        <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-400">
                                            {load.freightCalculationType === FreightCalculationType.Fixed 
                                                ? 'Frete Empresa Fixo (R$)' 
                                                : 'Frete Empresa (R$/ton)'}
                                        </label>
                                        <label className="flex items-center space-x-1 cursor-pointer select-none" title="Indica que além do frete incide pedágio">
                                            <input 
                                              type="checkbox" 
                                              checked={leg2.companyFreightHasToll || false} 
                                              onChange={(e) => handleLegChange(1, 'companyFreightHasToll', e.target.checked)} 
                                              className="h-3 w-3 rounded border-gray-300 text-emerald-700 focus:ring-emerald-600" 
                                            />
                                            <span className="text-[10px] font-bold text-gray-600 dark:text-gray-300">+ Pedágio</span>
                                        </label>
                                    </div>
                                    <input 
                                      value={leg2.companyFreightValuePerTon || ''} 
                                      onChange={(e) => handleLegChange(1, 'companyFreightValuePerTon', e.target.value)} 
                                      type="number" 
                                      placeholder={load.freightCalculationType === FreightCalculationType.Fixed ? "Ex: 4000" : "0"} 
                                      className="py-1.5 px-2.5 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white font-bold text-sm shadow-2xs" 
                                      step="0.01"
                                    />
                                </div>

                                {(load.freightCalculationType === FreightCalculationType.PerTonPlusIcms || leg2.hasIcms) && (
                                    <div className="space-y-1">
                                        <div className="flex justify-between items-center">
                                            <label className={`block text-[11px] font-semibold ${load.freightCalculationType === FreightCalculationType.PerTonPlusIcms ? 'text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wide' : 'text-gray-600 dark:text-gray-400'}`}>
                                                ICMS (%)
                                            </label>
                                            {load.freightCalculationType === FreightCalculationType.PerTonPlusIcms && (leg2.companyFreightValuePerTon || 0) > 0 && (leg2.icmsPercentage || 0) > 0 ? (
                                                <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                                                    +{((leg2.companyFreightValuePerTon || 0) * ((leg2.icmsPercentage || 0) / 100)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/t
                                                </span>
                                            ) : null}
                                        </div>
                                        <input 
                                          value={leg2.icmsPercentage || ''} 
                                          onChange={(e) => handleLegChange(1, 'icmsPercentage', e.target.value)} 
                                          type="number" 
                                          placeholder="Ex: 12" 
                                          className={`py-1.5 px-2.5 w-full border ${load.freightCalculationType === FreightCalculationType.PerTonPlusIcms ? 'border-2 border-blue-400 dark:border-blue-500 font-bold' : 'border-gray-300 dark:border-gray-600'} rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white shadow-2xs`} 
                                          step="0.01"
                                        />
                                    </div>
                                )}

                                <div className="space-y-1">
                                    <div className="flex justify-between items-center">
                                        <label className="block text-[11px] font-bold text-emerald-600 uppercase tracking-wide">
                                            {load.freightCalculationType === FreightCalculationType.Fixed 
                                                ? 'Frete PJ Fixo (R$)' 
                                                : 'Frete PJ (R$/ton)'}
                                        </label>
                                        <label className="flex items-center space-x-1 cursor-pointer select-none" title="Indica que além do frete incide pedágio">
                                            <input 
                                              type="checkbox" 
                                              checked={leg2.driverFreightHasToll || false} 
                                              onChange={(e) => handleLegChange(1, 'driverFreightHasToll', e.target.checked)} 
                                              className="h-3 w-3 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500" 
                                            />
                                            <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">+ Pedágio</span>
                                        </label>
                                    </div>
                                    <input 
                                      value={leg2.driverFreightValuePerTon || ''} 
                                      onChange={(e) => handleLegChange(1, 'driverFreightValuePerTon', e.target.value)} 
                                      type="number" 
                                      placeholder={load.freightCalculationType === FreightCalculationType.Fixed ? "Ex: 3200" : "0"} 
                                      className="py-1.5 px-2.5 w-full border-2 border-emerald-400 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white font-bold text-sm shadow-2xs" 
                                      step="0.01"
                                    />
                                </div>

                                <div className="space-y-1">
                                    <div className="flex justify-between items-center">
                                        <label className="block text-[11px] font-bold text-orange-600 uppercase tracking-wide">
                                            {load.freightCalculationType === FreightCalculationType.Fixed 
                                                ? 'Frete PF Fixo (R$)' 
                                                : 'Frete PF (R$/ton)'}
                                        </label>
                                        <label className="flex items-center space-x-1 cursor-pointer select-none" title="Indica que além do frete incide pedágio">
                                            <input 
                                              type="checkbox" 
                                              checked={leg2.driverFreightPfHasToll || false} 
                                              onChange={(e) => handleLegChange(1, 'driverFreightPfHasToll', e.target.checked)} 
                                              className="h-3 w-3 rounded border-gray-300 text-orange-600 focus:ring-orange-500" 
                                            />
                                            <span className="text-[10px] font-bold text-orange-600 dark:text-orange-400">+ Ped</span>
                                        </label>
                                    </div>
                                    <input 
                                      value={leg2.driverFreightValuePerTonPf || ''} 
                                      onChange={(e) => handleLegChange(1, 'driverFreightValuePerTonPf', e.target.value)} 
                                      type="number" 
                                      placeholder={load.freightCalculationType === FreightCalculationType.Fixed ? "Ex: 3200" : "0"} 
                                      className="py-1.5 px-2.5 w-full border-2 border-orange-300 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white font-bold text-sm shadow-2xs" 
                                      step="0.01"
                                    />
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Summary Cards Row (Margins) */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {/* Card 1: Frete Empresa */}
                    <div className="p-2.5 bg-gray-100 dark:bg-gray-900/60 rounded-xl border border-gray-200 dark:border-gray-800 flex items-center justify-between">
                        <div>
                            <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider block">
                                {load.freightCalculationType === FreightCalculationType.Fixed 
                                    ? 'Frete Empresa (Fixo Total)' 
                                    : load.freightCalculationType === FreightCalculationType.PerTonPlusIcms 
                                        ? 'Frete Empresa (Total Est.)' 
                                        : 'Frete Empresa (Total R$/ton)'}
                            </span>
                            <p className="text-base font-black text-gray-900 dark:text-white">
                              {displayCompanyFreightTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                              {hasCompanyToll && <span className="ml-1 text-xs font-bold text-emerald-600 dark:text-emerald-400">+ Ped</span>}
                            </p>
                            {load.freightCalculationType === FreightCalculationType.PerTonPlusIcms && (
                                <span className="text-[10px] text-gray-500 dark:text-gray-400 block">
                                    Base: {totalCompanyFreight.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/t + {leg1.icmsPercentage || 0}% ICMS (+{((totalCompanyFreight * ((leg1.icmsPercentage || 0) / 100))).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/t)
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Card 2: Frete PJ / Margem PJ */}
                    <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800 flex items-center justify-between">
                        <div>
                            <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider block">
                                {load.freightCalculationType === FreightCalculationType.Fixed ? 'Frete PJ (Fixo) / Margem' : 'Frete PJ / Margem PJ'}
                            </span>
                            <p className="text-base font-black text-emerald-900 dark:text-emerald-300">
                              {displayDriverFreightPjTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                              {hasDriverPjToll && <span className="ml-1 text-xs font-bold text-emerald-600 dark:text-emerald-400">+ Ped</span>}
                            </p>
                        </div>
                        <span className="bg-emerald-200 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200 text-xs font-extrabold px-2 py-0.5 rounded-md">
                          {marginPjPercentage}
                        </span>
                    </div>

                    {/* Card 3: Frete PF / Margem PF */}
                    <div className="p-2.5 bg-orange-50 dark:bg-orange-950/30 rounded-xl border border-orange-200 dark:border-orange-800 flex items-center justify-between">
                        <div>
                            <span className="text-[10px] font-bold text-orange-700 dark:text-orange-400 uppercase tracking-wider block">
                                {load.freightCalculationType === FreightCalculationType.Fixed ? 'Frete PF (Fixo) / Margem' : 'Frete PF / Margem PF'}
                            </span>
                            <p className="text-base font-black text-orange-900 dark:text-orange-300">
                              {displayDriverFreightPfTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                              {hasDriverPfToll && <span className="ml-1 text-xs font-bold text-orange-600 dark:text-orange-400">+ Ped</span>}
                            </p>
                        </div>
                        <span className="bg-emerald-200 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200 text-xs font-extrabold px-2 py-0.5 rounded-md">
                          {marginPfPercentage}
                        </span>
                    </div>
                </div>

                {/* Comissão de Vendedor Externo & Custo Financeiro */}
                <div className="border-t dark:border-gray-700 pt-4">
                    <div className="flex justify-between items-center mb-2 flex-wrap gap-2">
                        <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200">Comissão de Vendedor Externo & Custos</h3>
                        <div className="flex items-center gap-2">
                            {!showSalesperson && (
                                <button 
                                    type="button" 
                                    onClick={() => setShowSalesperson(true)}
                                    className="flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 cursor-pointer"
                                >
                                    <UserPlusIcon className="h-3.5 w-3.5" />
                                    <span>Adicionar Vendedor</span>
                                </button>
                            )}
                            {!showFinancialCost && (
                                <button 
                                    type="button" 
                                    onClick={() => {
                                        setShowFinancialCost(true);
                                        setLoad(prev => ({ 
                                            ...prev, 
                                            financialCostEnabled: true,
                                            financialCostMonthlyRate: prev.financialCostMonthlyRate || 2.0,
                                            financialCostDaysTerm: prev.financialCostDaysTerm || 30,
                                            financialCostBaseDays: prev.financialCostBaseDays || 30,
                                        }));
                                    }}
                                    className="flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 dark:text-blue-400 cursor-pointer"
                                >
                                    <CircleDollarSign className="h-3.5 w-3.5" />
                                    <span>+ Adicionar Custo Financeiro</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {showSalesperson && (
                        <div className="p-3.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900/40 shadow-xs space-y-2.5 mb-3">
                            <div className="flex justify-between items-center">
                                <h4 className="font-bold text-xs text-gray-500 uppercase tracking-wider">Dados do Vendedor</h4>
                                <button 
                                    type="button" 
                                    onClick={() => {
                                        setShowSalesperson(false);
                                        setLoad(prev => ({ ...prev, salespersonName: '', salespersonCommissionPerTon: 0 }));
                                    }}
                                    className="text-xs font-bold text-red-500 hover:text-red-700 cursor-pointer"
                                >
                                    Remover
                                </button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">Nome do Vendedor</label>
                                    <input 
                                        name="salespersonName" 
                                        value={load.salespersonName || ''} 
                                        onChange={handleChange} 
                                        placeholder="Ex: João da Silva" 
                                        className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">Comissão (R$/Ton)</label>
                                    <input 
                                        name="salespersonCommissionPerTon" 
                                        value={load.salespersonCommissionPerTon || ''} 
                                        onChange={handleChange} 
                                        type="number" 
                                        placeholder="Ex: 2,00" 
                                        className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white" 
                                        step="0.01"
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {showFinancialCost && (
                        <div className="p-3.5 border border-blue-200 dark:border-blue-900/60 rounded-xl bg-blue-50/30 dark:bg-blue-950/20 shadow-xs space-y-3">
                            <div className="flex justify-between items-center pb-2 border-b border-blue-100 dark:border-blue-900/40">
                                <div className="flex items-center gap-1.5">
                                    <Landmark className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                                    <h4 className="font-bold text-xs text-blue-900 dark:text-blue-200 uppercase tracking-wider">Custo Financeiro da Carga</h4>
                                    <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300">
                                        Pro Rata
                                    </span>
                                </div>
                                <button 
                                    type="button" 
                                    onClick={() => {
                                        setShowFinancialCost(false);
                                        setLoad(prev => ({ 
                                            ...prev, 
                                            financialCostEnabled: false, 
                                            financialCostMonthlyRate: 0, 
                                            financialCostDaysTerm: 30, 
                                            financialCostBaseDays: 30,
                                            financialCostEffectiveRate: 0, 
                                            financialCostPerTon: 0, 
                                            financialCostTotal: 0 
                                        }));
                                    }}
                                    className="text-xs font-bold text-red-500 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
                                >
                                    Remover / Desativar
                                </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                {/* 1. Taxa Mensal (% a.m.) */}
                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                                        Taxa Mensal (% a.m.)
                                    </label>
                                    <div className="relative">
                                        <input 
                                            name="financialCostMonthlyRate" 
                                            type="number" 
                                            step="0.01"
                                            min="0"
                                            value={load.financialCostMonthlyRate || ''} 
                                            onChange={e => {
                                                const raw = e.target.value;
                                                if (raw === '') {
                                                    setLoad(prev => ({ ...prev, financialCostMonthlyRate: undefined }));
                                                    return;
                                                }
                                                const val = parseFloat(raw);
                                                setLoad(prev => ({ ...prev, financialCostMonthlyRate: isNaN(val) ? undefined : val }));
                                            }}
                                            placeholder="Ex: 2,00" 
                                            className="py-2 pl-3 pr-12 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm font-semibold text-gray-900 dark:text-white"
                                        />
                                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400 dark:text-gray-400">
                                            % a.m.
                                        </span>
                                    </div>
                                </div>

                                {/* 2. Base de Cálculo (dias) */}
                                <div>
                                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                                        Base de Cálculo
                                    </label>
                                    <select 
                                        name="financialCostBaseDays"
                                        value={load.financialCostBaseDays || 30}
                                        onChange={e => {
                                            const val = parseInt(e.target.value, 10);
                                            setLoad(prev => ({ ...prev, financialCostBaseDays: isNaN(val) ? 30 : val }));
                                        }}
                                        className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm font-semibold text-gray-900 dark:text-white"
                                    >
                                        <option value="30">30 dias (Mês comercial pro rata)</option>
                                        <option value="360">360 dias (Ano comercial)</option>
                                        <option value="365">365 dias (Ano civil)</option>
                                    </select>
                                </div>

                                {/* 3. Prazo de Pagamento da Carga (Dias) */}
                                <div>
                                    <div className="flex justify-between items-center mb-1">
                                        <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                                            Prazo de Recebimento
                                        </label>
                                        <div className="flex items-center gap-1">
                                            {[30, 45, 60].map(dias => (
                                                <button
                                                    key={dias}
                                                    type="button"
                                                    onClick={() => setLoad(prev => ({ ...prev, financialCostDaysTerm: dias }))}
                                                    className={`px-1.5 py-0.5 text-[10px] font-bold rounded transition-colors cursor-pointer ${
                                                        Number(load.financialCostDaysTerm) === dias
                                                            ? 'bg-blue-600 text-white'
                                                            : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200'
                                                    }`}
                                                >
                                                    {dias}d
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="relative">
                                        <input 
                                            name="financialCostDaysTerm" 
                                            type="number" 
                                            min="0"
                                            value={load.financialCostDaysTerm || ''} 
                                            onChange={e => {
                                                const raw = e.target.value;
                                                if (raw === '') {
                                                    setLoad(prev => ({ ...prev, financialCostDaysTerm: undefined }));
                                                    return;
                                                }
                                                const val = parseInt(raw, 10);
                                                setLoad(prev => ({ ...prev, financialCostDaysTerm: isNaN(val) ? undefined : val }));
                                            }}
                                            placeholder="Ex: 45" 
                                            className="py-2 pl-3 pr-12 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm font-semibold text-gray-900 dark:text-white"
                                        />
                                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400 dark:text-gray-400">
                                            dias
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* 4. Painel de Pré-Visualização / Resumo em Tempo Real */}
                            <div className="p-3 bg-white dark:bg-slate-800/90 rounded-lg border border-blue-200/80 dark:border-blue-800/60 shadow-2xs">
                                <div className="text-[11px] font-bold text-blue-900 dark:text-blue-300 uppercase tracking-tight mb-2 flex items-center justify-between">
                                    <span className="flex items-center gap-1">
                                        <BadgePercent className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                                        Memória de Cálculo & Pré-Visualização
                                    </span>
                                    <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 lowercase">
                                        incidência s/ frete empresa
                                    </span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    <div className="p-2 rounded-md bg-blue-50/60 dark:bg-slate-700/50 border border-blue-100 dark:border-slate-600">
                                        <p className="text-[10px] text-gray-500 dark:text-gray-400 font-medium">Alíquota Efetiva</p>
                                        <p className="text-sm font-black text-blue-700 dark:text-blue-300 font-mono">
                                            {effectiveFinancialRate.toFixed(2).replace('.', ',')}%
                                        </p>
                                        <p className="text-[9px] text-gray-400 dark:text-gray-500 mt-0.5">
                                            {load.financialCostMonthlyRate || 0}% a.m. × ({load.financialCostDaysTerm || 30}/{load.financialCostBaseDays || 30}d)
                                        </p>
                                    </div>
                                    <div className="p-2 rounded-md bg-blue-50/60 dark:bg-slate-700/50 border border-blue-100 dark:border-slate-600">
                                        <p className="text-[10px] text-gray-500 dark:text-gray-400 font-medium">Custo por Tonelada</p>
                                        <p className="text-sm font-black text-rose-600 dark:text-rose-400 font-mono">
                                            R$ {financialCostPerTon.toFixed(2).replace('.', ',')} / ton
                                        </p>
                                        <p className="text-[9px] text-gray-400 dark:text-gray-500 mt-0.5">
                                            s/ Frete Empresa R$ {totalCompanyFreight.toFixed(2).replace('.', ',')}/t
                                        </p>
                                    </div>
                                    <div className="p-2 rounded-md bg-blue-50/60 dark:bg-slate-700/50 border border-blue-100 dark:border-slate-600">
                                        <p className="text-[10px] text-gray-500 dark:text-gray-400 font-medium">Custo Total Estimado</p>
                                        <p className="text-sm font-black text-rose-600 dark:text-rose-400 font-mono">
                                            R$ {financialCostTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </p>
                                        <p className="text-[9px] text-gray-400 dark:text-gray-500 mt-0.5">
                                            calculado p/ lote de {(load.totalVolume || 0).toLocaleString('pt-BR')} ton
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Tipos de Veículos Permitidos */}
                <div className="border-t dark:border-gray-700 pt-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200">
                            Tipos de Veículos Permitidos
                            {load.allowedVehicleTypes && load.allowedVehicleTypes.length > 0 && (
                                <span className="ml-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                                    ({load.allowedVehicleTypes.length})
                                </span>
                            )}
                        </h3>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={handleRestoreDefaultAllowedTypes}
                                className="px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 rounded-lg transition-colors cursor-pointer"
                            >
                                Restaurar Padrão (8)
                            </button>
                            {load.allowedVehicleTypes && load.allowedVehicleTypes.length > 0 && (
                                <button
                                    type="button"
                                    onClick={handleClearAllAllowedTypes}
                                    className="px-2.5 py-1 text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-900/40 border border-red-200 dark:border-red-800/60 rounded-lg transition-colors cursor-pointer"
                                >
                                    Limpar Todos
                                </button>
                            )}
                        </div>
                    </div>
                    
                    <div className="p-3.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900/40 shadow-xs space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Tipo de Conjunto</label>
                                <select 
                                  value={currentSetType} 
                                  onChange={(e) => setCurrentSetType(e.target.value as VehicleSetType)} 
                                  className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                                >
                                    {Object.values(VehicleSetType).map(st => <option key={st} value={st}>{st}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">Carrocerias</label>
                                <div className="flex flex-wrap gap-3">
                                    {Object.values(VehicleBodyType).map(bt => (
                                        <label key={bt} className="flex items-center space-x-1.5 cursor-pointer select-none">
                                            <input 
                                              type="checkbox" 
                                              checked={currentBodyTypes.includes(bt)} 
                                              onChange={() => handleToggleBodyType(bt)} 
                                              className="h-3.5 w-3.5 rounded border-gray-300 text-emerald-700 focus:ring-emerald-600"
                                            />
                                            <span className="text-xs font-medium text-gray-700 dark:text-gray-300">{bt}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        </div>
                        <button 
                          type="button" 
                          onClick={handleAddAllowedType} 
                          className="w-full py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 font-bold rounded-lg transition-all text-xs cursor-pointer"
                        >
                          Adicionar Regra
                        </button>
                    </div>

                    {/* Display Added Rules Pills */}
                    {(load.allowedVehicleTypes && load.allowedVehicleTypes.length > 0) && (
                        <div className="space-y-1.5">
                            {load.allowedVehicleTypes.map(avt => (
                                <div 
                                  key={avt.setType} 
                                  className="flex flex-wrap justify-between items-center gap-2 p-2.5 bg-blue-50/80 dark:bg-blue-900/30 border border-blue-100 dark:border-blue-800/50 rounded-lg shadow-2xs"
                                >
                                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                                        <span className="text-xs font-bold text-gray-900 dark:text-gray-100">
                                            {avt.setType}:
                                        </span>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {Object.values(VehicleBodyType).map(bt => {
                                                const active = avt.bodyTypes.includes(bt);
                                                return (
                                                    <button
                                                        key={bt}
                                                        type="button"
                                                        onClick={() => handleToggleAllowedRowBodyType(avt.setType, bt)}
                                                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer border ${
                                                            active
                                                                ? 'bg-blue-600 text-white border-blue-600'
                                                                : 'bg-white/70 dark:bg-gray-800/70 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700 hover:border-blue-400'
                                                        }`}
                                                        title={active ? `Remover ${bt}` : `Adicionar ${bt}`}
                                                    >
                                                        {bt}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <button 
                                      type="button" 
                                      onClick={() => handleRemoveAllowedType(avt.setType)} 
                                      className="p-1 text-red-500 hover:text-red-700 cursor-pointer shrink-0"
                                      title="Remover conjunto"
                                    >
                                      <XIcon className="w-3.5 h-3.5"/>
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Administração */}
                <div className="border-t dark:border-gray-700 pt-4 space-y-3">
                    <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200">Administração</h3>
                    
                    <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Comercial Responsável</label>
                        <select 
                          name="createdById" 
                          value={load.createdById || currentUser.id} 
                          onChange={handleChange} 
                          className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                        >
                            {commercialUsers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </select>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Produto</label>
                            <select 
                              name="productId" 
                              value={load.productId} 
                              onChange={handleChange} 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white" 
                              required
                            >
                                {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Tipo de Embalagem</label>
                            <input 
                              list="packaging-options-list-step3"
                              name="packaging" 
                              value={load.packaging ?? 'Granel'} 
                              onChange={handleChange} 
                              type="text" 
                              placeholder="Granel, Bigbag, Sacos..."
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white" 
                            />
                            <datalist id="packaging-options-list-step3">
                                <option value="Granel" />
                                <option value="Bigbag" />
                                <option value="Sacos" />
                                <option value="Granel / Caçamba" />
                                <option value="Fardos" />
                                <option value="Tambores" />
                            </datalist>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Nº do Pedido</label>
                            <input 
                              name="orderNumber" 
                              value={load.orderNumber || ''} 
                              onChange={handleChange} 
                              type="text" 
                              placeholder="Ex: PED-12345, 45009823"
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white" 
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Status da Carga</label>
                            <select 
                              name="status" 
                              value={load.status} 
                              onChange={handleChange} 
                              className="py-2 px-3 w-full border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
                            >
                                {Object.values(CargoStatus).map(s => <option key={s} value={s}>{s}</option>)}
                            </select>
                        </div>
                    </div>
                </div>

            </div>
          )}
          </div>

          {/* Footer Navigation */}
          <div className="mt-3 flex justify-between items-center border-t dark:border-gray-700 pt-2.5 shrink-0">
              <div>
                  {step > 1 && (
                    <button 
                      type="button" 
                      onClick={prevStep} 
                      className="py-1.5 px-4 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 text-sm font-semibold rounded-xl transition-all"
                    >
                      Anterior
                    </button>
                  )}
              </div>
              <div className="flex items-center space-x-2.5">
                  <button 
                    type="button" 
                    onClick={onClose} 
                    className="py-1.5 px-3.5 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-white text-sm font-semibold transition-all"
                  >
                    Cancelar
                  </button>

                  {step < STEPS.length && (
                    <button 
                      type="button" 
                      onClick={nextStep} 
                      className="py-1.5 px-5 bg-[#0F5132] hover:bg-[#0B3C21] text-white text-sm font-bold rounded-xl shadow-md transition-all active:scale-95"
                    >
                      Próximo
                    </button>
                  )}

                  {step === STEPS.length && (
                    <button 
                      type="submit" 
                      disabled={isSubmitting}
                      className="py-1.5 px-5 bg-[#0F5132] hover:bg-[#0B3C21] text-white text-sm font-bold rounded-xl shadow-lg shadow-emerald-950/20 transition-all active:scale-95 disabled:opacity-50"
                    >
                      {isSubmitting ? 'Salvando...' : (!loadToEdit && loadToDuplicate ? 'Salvar Nova Carga' : 'Salvar Carga')}
                    </button>
                  )}
              </div>
          </div>
        </form>

        <QuickLocationModal
          isOpen={isQuickLocationModalOpen}
          onClose={() => setIsQuickLocationModalOpen(false)}
          onSaved={handleQuickLocationSaved}
          initialName={quickLocationInitialName}
          initialCity={quickLocationInitialCity}
          initialMapLink={quickLocationInitialMapLink}
          existingLocation={quickLocationExisting}
        />
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};

export default LoadFormModal;
