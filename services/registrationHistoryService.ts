import { supabase } from '../supabase';
import type { HistoryLog, User } from '../types';

export type RegistrationEntityType =
  | 'client'
  | 'owner'
  | 'driver'
  | 'vehicle'
  | 'location'
  | 'product'
  | 'risk_query_type'
  | 'user'
  | 'branch'
  | 'appearance'
  | 'system_monitor';

const SUPABASE_REG_HISTORY_RECORD_ID = 893;
const LOCAL_REG_HISTORY_KEY = 'transcunha_registration_history_v1';
const MAX_LOGS_PER_ENTITY = 100;

type HistoryStore = Record<string, HistoryLog[]>;

class RegistrationHistoryService {
  private cache: HistoryStore | null = null;
  private fetched = false;

  private getKey(entityType: RegistrationEntityType, entityId: string): string {
    return `${entityType}:${entityId}`;
  }

  private readLocal(): HistoryStore {
    try {
      const raw = localStorage.getItem(LOCAL_REG_HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  }

  private saveLocal(store: HistoryStore): void {
    try {
      localStorage.setItem(LOCAL_REG_HISTORY_KEY, JSON.stringify(store));
    } catch {}
  }

  private mergeStores(a: HistoryStore, b: HistoryStore): HistoryStore {
    const merged: HistoryStore = { ...a };
    for (const [k, list] of Object.entries(b || {})) {
      if (!Array.isArray(list)) continue;
      const existing = merged[k] || [];
      const byId = new Map<string, HistoryLog>();
      for (const item of [...existing, ...list]) {
        if (item && item.id) byId.set(item.id, item);
      }
      merged[k] = Array.from(byId.values())
        .sort((x, y) => new Date(y.timestamp).getTime() - new Date(x.timestamp).getTime())
        .slice(0, MAX_LOGS_PER_ENTITY);
    }
    return merged;
  }

  async syncFromRemote(): Promise<HistoryStore> {
    const local = this.readLocal();
    try {
      const { data, error } = await supabase
        .from('profile_permissions')
        .select('permissions')
        .eq('id', SUPABASE_REG_HISTORY_RECORD_ID)
        .maybeSingle();

      if (!error && data?.permissions && typeof data.permissions === 'object') {
        const merged = this.mergeStores(local, data.permissions as HistoryStore);
        this.cache = merged;
        this.fetched = true;
        this.saveLocal(merged);
        return merged;
      }
    } catch (err) {
      console.warn('[RegistrationHistoryService] Erro ao buscar histórico remoto:', err);
    }
    this.cache = local;
    this.fetched = true;
    return local;
  }

  getHistory(entityType: RegistrationEntityType, entityId: string): HistoryLog[] {
    if (!entityId) return [];
    const store = this.cache || this.readLocal();
    return store[this.getKey(entityType, entityId)] || [];
  }

  async getHistoryFresh(entityType: RegistrationEntityType, entityId: string): Promise<HistoryLog[]> {
    const store = await this.syncFromRemote();
    return store[this.getKey(entityType, entityId)] || [];
  }

  async recordAction(
    entityType: RegistrationEntityType,
    entityId: string,
    description: string,
    user: User | null | undefined
  ): Promise<void> {
    if (!entityId) return;
    const key = this.getKey(entityType, entityId);
    const entry: HistoryLog = {
      id: `reghist_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      userId: user?.id || 'system',
      description,
    };

    const current = this.fetched ? (this.cache || this.readLocal()) : await this.syncFromRemote();
    const nextStore = this.mergeStores(current, { [key]: [entry] });
    this.cache = nextStore;
    this.saveLocal(nextStore);

    try {
      await supabase.from('profile_permissions').upsert({
        id: SUPABASE_REG_HISTORY_RECORD_ID,
        permissions: nextStore,
      });
    } catch (err) {
      console.warn('[RegistrationHistoryService] Erro ao salvar histórico remoto:', err);
    }
  }
}

export const registrationHistoryService = new RegistrationHistoryService();
