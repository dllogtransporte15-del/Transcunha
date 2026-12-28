import { supabase } from '../supabase';
import type { User } from '../types';
import { isDemoUser } from '../auth';

export const SUPABASE_FINANCIAL_AUDIT_LOG_ID = 900;
const LOCAL_STORAGE_KEY = 'transcunha_financial_audit_log_v1';
const AUDIT_LOG_UPDATED_EVENT = 'transcunha:financial_audit_log_updated';
const MAX_AUDIT_ENTRIES = 1000;

export type FinancialAuditModule =
  | 'payables'
  | 'receivables'
  | 'result-1'
  | 'result-2'
  | 'result-3'
  | 'control-shipments'
  | 'control-fiscal'
  | 'control-banking'
  | 'treasury';

export type FinancialAuditActionType =
  | 'create'
  | 'update'
  | 'delete'
  | 'payment'
  | 'reopen'
  | 'import'
  | 'reconcile'
  | 'attachment';

export interface FinancialAuditLogEntry {
  id: string;
  timestamp: string;
  module: FinancialAuditModule;
  action: FinancialAuditActionType;
  userId: string;
  userName: string;
  userRole?: string;
  entityLabel?: string;
  fieldName?: string;
  previousValue?: string;
  newValue?: string;
  description: string;
}

interface FinancialAuditLogPayload {
  entries: FinancialAuditLogEntry[];
  updatedAt: string;
}

export const FINANCIAL_AUDIT_MODULE_META: Record<
  FinancialAuditModule,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  payables: {
    label: 'Contas a Pagar',
    shortLabel: 'Contas a Pagar',
    badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30',
  },
  receivables: {
    label: 'Contas a Receber',
    shortLabel: 'Contas a Receber',
    badgeClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30',
  },
  'result-1': {
    label: '1º Resultado',
    shortLabel: '1º Resultado',
    badgeClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30',
  },
  'result-2': {
    label: '2º Resultado',
    shortLabel: '2º Resultado',
    badgeClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-500/30',
  },
  'result-3': {
    label: '3º Resultado',
    shortLabel: '3º Resultado',
    badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30',
  },
  'control-shipments': {
    label: 'Planilha Embarque',
    shortLabel: 'Planilha Embarque',
    badgeClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30',
  },
  'control-fiscal': {
    label: 'Controladoria Fiscal',
    shortLabel: 'Fiscal',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  'control-banking': {
    label: 'Controladoria Bancária & OFX',
    shortLabel: 'Bancária / OFX',
    badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
  },
  treasury: {
    label: 'Gestão Financeira / Tesouraria',
    shortLabel: 'Tesouraria',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
  },
};

export const FINANCIAL_AUDIT_ACTION_META: Record<
  FinancialAuditActionType,
  { label: string; badgeClass: string }
> = {
  create: {
    label: 'Criação',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  update: {
    label: 'Alteração',
    badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  },
  payment: {
    label: 'Baixa / Pagamento',
    badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
  },
  reopen: {
    label: 'Reabertura',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  delete: {
    label: 'Exclusão',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
  import: {
    label: 'Importação',
    badgeClass: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
  },
  reconcile: {
    label: 'Conciliação',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
  },
  attachment: {
    label: 'Anexo / Extrato',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  },
};

let memoryEntriesCache: FinancialAuditLogEntry[] | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function mergeAuditLists(
  a: FinancialAuditLogEntry[],
  b: FinancialAuditLogEntry[]
): FinancialAuditLogEntry[] {
  const byId = new Map<string, FinancialAuditLogEntry>();
  for (const item of [...(a || []), ...(b || [])]) {
    if (item && item.id) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((x, y) => new Date(y.timestamp).getTime() - new Date(x.timestamp).getTime())
    .slice(0, MAX_AUDIT_ENTRIES);
}

function readLocalEntries(): FinancialAuditLogEntry[] {
  if (memoryEntriesCache) return memoryEntriesCache;
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryEntriesCache = parsed;
        return parsed;
      }
      if (parsed && Array.isArray(parsed.entries)) {
        memoryEntriesCache = parsed.entries;
        return parsed.entries;
      }
    }
  } catch {
    /* ignore */
  }
  return [];
}

function saveLocalEntries(entries: FinancialAuditLogEntry[]): void {
  memoryEntriesCache = entries;
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    try {
      // Mantém ao menos os 300 mais recentes se cota local estiver próxima do limite
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(entries.slice(0, 300)));
    } catch {
      /* ignore */
    }
  }
}

function notifyAuditLogUpdated(entries: FinancialAuditLogEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(AUDIT_LOG_UPDATED_EVENT, { detail: entries }));
  } catch {
    /* ignore */
  }
}

export function getLocalFinancialAuditLogs(): FinancialAuditLogEntry[] {
  return readLocalEntries();
}

export async function fetchFinancialAuditLogs(): Promise<FinancialAuditLogEntry[]> {
  const local = readLocalEntries();
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', SUPABASE_FINANCIAL_AUDIT_LOG_ID)
      .maybeSingle();

    if (!error && data?.permissions && typeof data.permissions === 'object') {
      const payload = data.permissions as Partial<FinancialAuditLogPayload>;
      if (Array.isArray(payload.entries)) {
        const merged = mergeAuditLists(local, payload.entries);
        saveLocalEntries(merged);
        notifyAuditLogUpdated(merged);
        return merged;
      }
    }
  } catch (err) {
    console.warn('[FinancialAuditLog] Erro ao buscar log remoto:', err);
  }
  return local;
}

export interface RecordFinancialAuditParams {
  module: FinancialAuditModule;
  action: FinancialAuditActionType;
  user?: User | null;
  entityLabel?: string;
  fieldName?: string;
  previousValue?: string;
  newValue?: string;
  description: string;
}

/**
 * Registra uma alteração no Log de Alterações do Financeiro (instantâneo em memória + localStorage
 * e sincronizado de forma assíncrona e enfileirada no Supabase id=900).
 */
export function recordFinancialAuditLog(params: RecordFinancialAuditParams): void {
  if (isDemoUser(params.user)) return;

  const entry: FinancialAuditLogEntry = {
    id: `finlog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    module: params.module,
    action: params.action,
    userId: params.user?.id || 'system',
    userName: params.user?.name || 'Sistema / Operador',
    userRole: params.user?.profile ? String(params.user.profile) : undefined,
    entityLabel: params.entityLabel?.trim() || undefined,
    fieldName: params.fieldName?.trim() || undefined,
    previousValue: params.previousValue !== undefined ? String(params.previousValue) : undefined,
    newValue: params.newValue !== undefined ? String(params.newValue) : undefined,
    description: params.description,
  };

  const optimistic = mergeAuditLists([entry], readLocalEntries());
  saveLocalEntries(optimistic);
  notifyAuditLogUpdated(optimistic);

  writeQueue = writeQueue
    .then(async () => {
      try {
        const { data, error } = await supabase
          .from('profile_permissions')
          .select('permissions')
          .eq('id', SUPABASE_FINANCIAL_AUDIT_LOG_ID)
          .maybeSingle();

        let remoteEntries: FinancialAuditLogEntry[] = [];
        if (!error && data?.permissions && typeof data.permissions === 'object') {
          const payload = data.permissions as Partial<FinancialAuditLogPayload>;
          if (Array.isArray(payload.entries)) {
            remoteEntries = payload.entries;
          } else if (Object.keys(payload).length > 0) {
            console.warn('[FinancialAuditLog] Formato remoto inesperado em id=900 — abortando upsert.');
            return;
          }
        }

        const merged = mergeAuditLists(readLocalEntries(), remoteEntries);
        saveLocalEntries(merged);

        const nextPayload: FinancialAuditLogPayload = {
          entries: merged,
          updatedAt: new Date().toISOString(),
        };

        const { error: upsertErr } = await supabase
          .from('profile_permissions')
          .upsert({
            id: SUPABASE_FINANCIAL_AUDIT_LOG_ID,
            permissions: nextPayload,
          });

        if (!upsertErr) {
          notifyAuditLogUpdated(merged);
        }
      } catch (err) {
        console.warn('[FinancialAuditLog] Erro ao persistir log remoto:', err);
      }
    })
    .catch(() => {});
}

export function subscribeToFinancialAuditLogs(
  onUpdate: (entries: FinancialAuditLogEntry[]) => void
): () => void {
  const handleCustom = (ev: Event) => {
    const customEv = ev as CustomEvent<FinancialAuditLogEntry[]>;
    if (Array.isArray(customEv.detail)) {
      onUpdate(customEv.detail);
    }
  };

  const handleStorage = (ev: StorageEvent) => {
    if (ev.key === LOCAL_STORAGE_KEY) {
      memoryEntriesCache = null;
      onUpdate(readLocalEntries());
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(AUDIT_LOG_UPDATED_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
  }

  const channel = supabase
    .channel(`financial_audit_log_${Math.random().toString(36).slice(2, 9)}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'profile_permissions',
        filter: `id=eq.${SUPABASE_FINANCIAL_AUDIT_LOG_ID}`,
      },
      (payload: any) => {
        const perms = payload?.new?.permissions as Partial<FinancialAuditLogPayload> | undefined;
        if (perms && Array.isArray(perms.entries)) {
          const merged = mergeAuditLists(readLocalEntries(), perms.entries);
          saveLocalEntries(merged);
          onUpdate(merged);
        }
      }
    )
    .subscribe();

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(AUDIT_LOG_UPDATED_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    }
    supabase.removeChannel(channel);
  };
}

export function formatBrlAudit(val?: number | null): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(val) || 0);
}
