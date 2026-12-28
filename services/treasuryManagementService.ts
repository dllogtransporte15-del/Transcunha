import { supabase } from '../supabase';

export const SUPABASE_TREASURY_CONFIG_ID = 897;
const LEGACY_LOCAL_STORAGE_KEY = 'transcunha_treasury_management_config_v1';
const LOCAL_STORAGE_KEY = 'transcunha_treasury_management_config_v2';
const LOCAL_TREASURY_EVENT = 'transcunha_treasury_config_updated';
const REALTIME_CHANNEL = 'transcunha_treasury_management_realtime';

export interface TreasuryStatementHistoryEntry {
  fileUrl?: string;
  fileName: string;
  statementDate?: string;
  balance: number;
  syncedAt: string;
}

export interface TreasuryBankAccountItem {
  id: string;
  name: string;
  balance: number;
  cnpj?: string;
  agency?: string;
  accountNumber?: string;
  lastStatementFileUrl?: string;
  lastStatementFileName?: string;
  lastStatementDate?: string;
  lastSyncedAt?: string;
  statementHistory?: TreasuryStatementHistoryEntry[];
}

export interface ApplyStatementParams {
  accountId: string;
  newBankNameIfCreated?: string;
  newBalance: number;
  statementFileUrl?: string;
  statementFileName: string;
  statementDate?: string;
  agency?: string;
  accountNumber?: string;
}

/** Aplica um extrato sincronizado à conta bancária correspondente (mantém histórico de extratos por conta). */
export function applyStatementToTreasuryConfig<T extends { bankAccounts: TreasuryBankAccountItem[] }>(
  config: T,
  params: ApplyStatementParams
): T {
  const nowIso = new Date().toISOString();
  const entry: TreasuryStatementHistoryEntry = {
    fileUrl: params.statementFileUrl,
    fileName: params.statementFileName,
    statementDate: params.statementDate,
    balance: params.newBalance,
    syncedAt: nowIso,
  };
  const exists = config.bankAccounts.some(b => b.id === params.accountId);
  const bankAccounts: TreasuryBankAccountItem[] = exists
    ? config.bankAccounts.map(b =>
        b.id === params.accountId
          ? {
              ...b,
              balance: params.newBalance,
              agency: params.agency || b.agency,
              accountNumber: params.accountNumber || b.accountNumber,
              lastStatementFileUrl: params.statementFileUrl || b.lastStatementFileUrl,
              lastStatementFileName: params.statementFileName || b.lastStatementFileName,
              lastStatementDate: params.statementDate || b.lastStatementDate,
              lastSyncedAt: nowIso,
              statementHistory: [entry, ...(b.statementHistory || [])].slice(0, 24),
            }
          : b
      )
    : [
        ...config.bankAccounts,
        {
          id: params.accountId,
          name: params.newBankNameIfCreated || 'Nova Conta Bancária',
          balance: params.newBalance,
          agency: params.agency,
          accountNumber: params.accountNumber,
          lastStatementFileUrl: params.statementFileUrl,
          lastStatementFileName: params.statementFileName,
          lastStatementDate: params.statementDate,
          lastSyncedAt: nowIso,
          statementHistory: [entry],
        },
      ];
  return { ...config, bankAccounts };
}

export interface TreasuryCreditLimitItem {
  id: string;
  name: string;
  limitValue: number;
}

export interface TreasuryMonthlySnapshot {
  monthKey: string; // 'YYYY-MM'
  caixaReal: number;
  totalEmCaixa: number;
  updatedAt: string;
}

export interface TreasuryManagementConfig {
  bankAccounts: TreasuryBankAccountItem[];
  creditLimits: TreasuryCreditLimitItem[];
  cardLabels: Record<string, string>;
  faturaAtualizada: boolean;
  monthlySnapshots: Record<string, TreasuryMonthlySnapshot>;
  updatedAt?: string;
}

export const DEFAULT_TREASURY_BANK_ACCOUNTS: TreasuryBankAccountItem[] = [
  { id: 'bank_sicoob', name: 'Conta Sicoob', balance: 0 },
  { id: 'bank_itau', name: 'Conta Itaú', balance: 0 },
  { id: 'bank_bradesco', name: 'Conta Bradesco', balance: 0 },
  { id: 'bank_caixa', name: 'Conta Caixa (CEF)', balance: 0 },
  { id: 'bank_santander', name: 'Conta Santander', balance: 0 },
];

export const DEFAULT_TREASURY_CREDIT_LIMITS: TreasuryCreditLimitItem[] = [
  { id: 'limit_randon_sicoob', name: 'Disponível Randon / Sicoob', limitValue: 0 },
  { id: 'limit_rotativo', name: 'Rotativo / Cheque Especial', limitValue: 0 },
];

const DEFAULT_CONFIG: TreasuryManagementConfig = {
  bankAccounts: DEFAULT_TREASURY_BANK_ACCOUNTS,
  creditLimits: DEFAULT_TREASURY_CREDIT_LIMITS,
  cardLabels: {},
  faturaAtualizada: true,
  monthlySnapshots: {},
};

export function getLocalTreasuryConfig(): TreasuryManagementConfig {
  try {
    // Limpa cache legado (v1) que podia reter saldos fictícios antigos (ex.: R$ 1.090.000,00)
    try {
      localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
    } catch {}

    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TreasuryManagementConfig>;
      return {
        bankAccounts:
          Array.isArray(parsed.bankAccounts) && parsed.bankAccounts.length > 0
            ? parsed.bankAccounts
            : DEFAULT_TREASURY_BANK_ACCOUNTS,
        creditLimits:
          Array.isArray(parsed.creditLimits) && parsed.creditLimits.length > 0
            ? parsed.creditLimits
            : DEFAULT_TREASURY_CREDIT_LIMITS,
        cardLabels: parsed.cardLabels && typeof parsed.cardLabels === 'object' ? parsed.cardLabels : {},
        faturaAtualizada: parsed.faturaAtualizada !== undefined ? Boolean(parsed.faturaAtualizada) : true,
        monthlySnapshots:
          parsed.monthlySnapshots && typeof parsed.monthlySnapshots === 'object' ? parsed.monthlySnapshots : {},
        updatedAt: parsed.updatedAt,
      };
    }
  } catch (err) {
    console.warn('[TreasuryService] Erro ao ler config local:', err);
  }
  return {
    ...DEFAULT_CONFIG,
    bankAccounts: DEFAULT_TREASURY_BANK_ACCOUNTS.map(b => ({ ...b })),
    creditLimits: DEFAULT_TREASURY_CREDIT_LIMITS.map(l => ({ ...l })),
    cardLabels: {},
    monthlySnapshots: {},
  };
}

export async function fetchTreasuryConfig(): Promise<TreasuryManagementConfig> {
  const local = getLocalTreasuryConfig();
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', SUPABASE_TREASURY_CONFIG_ID)
      .maybeSingle();

    if (!error && data?.permissions) {
      const remote = data.permissions as Partial<TreasuryManagementConfig>;
      const merged: TreasuryManagementConfig = {
        bankAccounts:
          Array.isArray(remote.bankAccounts) && remote.bankAccounts.length > 0
            ? remote.bankAccounts
            : local.bankAccounts,
        creditLimits:
          Array.isArray(remote.creditLimits) && remote.creditLimits.length > 0
            ? remote.creditLimits
            : local.creditLimits,
        cardLabels: {
          ...(local.cardLabels || {}),
          ...(remote.cardLabels || {}),
        },
        faturaAtualizada:
          remote.faturaAtualizada !== undefined ? Boolean(remote.faturaAtualizada) : local.faturaAtualizada,
        monthlySnapshots: {
          ...(local.monthlySnapshots || {}),
          ...(remote.monthlySnapshots || {}),
        },
        updatedAt: remote.updatedAt || local.updatedAt,
      };
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
      } catch {}
      return merged;
    }
  } catch (err) {
    console.warn('[TreasuryService] Erro ao buscar config no Supabase:', err);
  }
  return local;
}

export async function saveTreasuryConfig(config: TreasuryManagementConfig): Promise<void> {
  const payload: TreasuryManagementConfig = {
    ...config,
    updatedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LOCAL_TREASURY_EVENT, { detail: payload }));
    }
  } catch (err) {
    console.warn('[TreasuryService] Erro ao salvar config local:', err);
  }

  try {
    await supabase.from('profile_permissions').upsert({
      id: SUPABASE_TREASURY_CONFIG_ID,
      permissions: payload,
    });
    try {
      const ch = supabase.channel(REALTIME_CHANNEL);
      ch.send({
        type: 'broadcast',
        event: 'treasury_updated',
        payload: { updatedAt: payload.updatedAt },
      });
    } catch {}
  } catch (err) {
    console.warn('[TreasuryService] Erro ao persistir config no Supabase:', err);
  }
}

const normalizeBankText = (val?: string | null): string =>
  String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[()]/g, ' ')
    .replace(/\b(conta|banco|cc|corrente|matriz|filial|s\.?a\.?|unibanco|economica|federal|cef)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Nome de exibição da conta (respeita renomeação via lápis na Tesouraria) */
export function getTreasuryBankDisplayName(
  acc: TreasuryBankAccountItem,
  config?: Pick<TreasuryManagementConfig, 'cardLabels'>
): string {
  return (config?.cardLabels && config.cardLabels[acc.id]) || acc.name;
}

/**
 * Resolve qual conta bancária da Tesouraria corresponde ao "Banco de Saída"
 * informado na baixa (aceita ID da conta, nome exato ou palavra-chave do banco, ex.: "Sicredi").
 */
export function resolveTreasuryBankAccountId(
  bankRef: string | undefined | null,
  config: Pick<TreasuryManagementConfig, 'bankAccounts' | 'cardLabels'>
): string | undefined {
  if (!bankRef) return undefined;
  const raw = String(bankRef).trim();
  if (!raw) return undefined;
  const accounts = config.bankAccounts || [];

  const byId = accounts.find(a => a.id === raw);
  if (byId) return byId.id;

  const target = normalizeBankText(raw);
  if (!target) return undefined;

  const exact = accounts.find(
    a =>
      normalizeBankText(a.name) === target ||
      normalizeBankText(getTreasuryBankDisplayName(a, config)) === target
  );
  if (exact) return exact.id;

  const partial = accounts.find(a => {
    const n1 = normalizeBankText(a.name);
    const n2 = normalizeBankText(getTreasuryBankDisplayName(a, config));
    return (
      (n1 && (n1.includes(target) || target.includes(n1))) ||
      (n2 && (n2.includes(target) || target.includes(n2)))
    );
  });
  return partial?.id;
}

export function subscribeToTreasuryConfig(onUpdate: () => void): () => void {
  const channel = supabase
    .channel(`${REALTIME_CHANNEL}_${Math.random().toString(36).slice(2, 7)}`)
    .on('broadcast', { event: 'treasury_updated' }, () => onUpdate())
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'profile_permissions',
        filter: `id=eq.${SUPABASE_TREASURY_CONFIG_ID}`,
      },
      () => onUpdate()
    )
    .subscribe();

  const handleLocalEvent = () => onUpdate();
  const handleStorageEvent = (e: StorageEvent) => {
    if (e.key === LOCAL_STORAGE_KEY) onUpdate();
  };
  const handleFocus = () => onUpdate();
  const handleVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      onUpdate();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(LOCAL_TREASURY_EVENT, handleLocalEvent);
    window.addEventListener('storage', handleStorageEvent);
    window.addEventListener('focus', handleFocus);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return () => {
    supabase.removeChannel(channel);
    if (typeof window !== 'undefined') {
      window.removeEventListener(LOCAL_TREASURY_EVENT, handleLocalEvent);
      window.removeEventListener('storage', handleStorageEvent);
      window.removeEventListener('focus', handleFocus);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
  };
}

export async function uploadBankStatementAttachment(file: File, accountId: string): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `bank_statements/${accountId}_${Date.now()}_${safeName}`;

  try {
    const { error } = await supabase.storage.from('shipment_attachments').upload(storagePath, file, {
      cacheControl: '31536000',
      upsert: true,
      contentType: file.type || 'application/octet-stream',
    });

    if (!error) {
      const { data } = supabase.storage.from('shipment_attachments').getPublicUrl(storagePath);
      if (data?.publicUrl) return data.publicUrl;
    }
  } catch (err) {
    console.warn('[TreasuryService] Falha no upload para Storage, usando fallback:', err);
  }

  // Fallback para Data URL se o arquivo for leve (<= 1.5MB)
  if (file.size <= 1.5 * 1024 * 1024) {
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }
  return '';
}
