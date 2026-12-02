import { supabase } from '../supabase';
import type { User } from '../types';
import { UserProfile } from '../types';

export const SUPABASE_OPERATOR_ACCESS_RECORD_ID = 892;
export const OPERATOR_PRESENCE_CHANNEL = 'transcunha_operator_presence_v1';
export const OPERATOR_ACCESS_SYNC_CHANNEL = 'transcunha_operator_access_sync_v1';
const LOCAL_ACCESS_LOGS_KEY = 'transcunha_operator_access_logs_v1';
const MAX_ACCESS_LOGS = 500;

export type OperatorAccessEventType = 'login' | 'session_restore' | 'logout';

export interface OperatorAccessLog {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  userProfile: string;
  branchId?: string;
  event: OperatorAccessEventType;
  timestamp: string;
  deviceType: 'Desktop' | 'Mobile';
}

export interface OnlineOperatorPresence {
  userId: string;
  name: string;
  email: string;
  profile: string;
  branchId?: string;
  currentPage?: string;
  onlineSince: string;
  lastActiveAt: string;
  deviceType: 'Desktop' | 'Mobile';
}

export interface OperatorAccessSnapshot {
  logs: OperatorAccessLog[];
  lastSeenMap: Record<string, string>;
  updatedAt?: string;
}

const detectDeviceType = (): 'Desktop' | 'Mobile' => {
  if (typeof navigator === 'undefined') return 'Desktop';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    ? 'Mobile'
    : 'Desktop';
};

export const isOperatorTrackable = (user: User | null | undefined): boolean => {
  if (!user) return false;
  return user.profile !== UserProfile.Motorista && user.profile !== UserProfile.Cliente;
};

class OperatorAccessService {
  private lastSessionLogTime: Record<string, number> = {};
  private currentPresenceMap: Record<string, OnlineOperatorPresence> = {};

  updatePresenceFromChannelState(state: Record<string, any>): void {
    const nextOnline: Record<string, OnlineOperatorPresence> = {};
    Object.entries(state || {}).forEach(([key, presences]) => {
      if (Array.isArray(presences) && presences.length > 0) {
        const latest = presences[presences.length - 1] as OnlineOperatorPresence;
        nextOnline[latest.userId || key] = latest;
      }
    });
    this.currentPresenceMap = nextOnline;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('transcunha:operator_presence_sync'));
    }
  }

  getOnlineOperatorsMap(): Record<string, OnlineOperatorPresence> {
    return this.currentPresenceMap;
  }

  getLocalSnapshot(): OperatorAccessSnapshot {
    try {
      const raw = localStorage.getItem(LOCAL_ACCESS_LOGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          logs: Array.isArray(parsed.logs) ? parsed.logs : [],
          lastSeenMap: parsed.lastSeenMap && typeof parsed.lastSeenMap === 'object' ? parsed.lastSeenMap : {},
          updatedAt: parsed.updatedAt,
        };
      }
    } catch {}
    return { logs: [], lastSeenMap: {} };
  }

  private saveLocalSnapshot(snapshot: OperatorAccessSnapshot): void {
    try {
      localStorage.setItem(LOCAL_ACCESS_LOGS_KEY, JSON.stringify(snapshot));
    } catch {}
  }

  async fetchRemoteSnapshot(): Promise<OperatorAccessSnapshot> {
    try {
      const { data, error } = await supabase
        .from('profile_permissions')
        .select('permissions')
        .eq('id', SUPABASE_OPERATOR_ACCESS_RECORD_ID)
        .maybeSingle();

      if (!error && data?.permissions) {
        const remote = data.permissions as OperatorAccessSnapshot;
        const snapshot: OperatorAccessSnapshot = {
          logs: Array.isArray(remote.logs) ? remote.logs : [],
          lastSeenMap: remote.lastSeenMap && typeof remote.lastSeenMap === 'object' ? remote.lastSeenMap : {},
          updatedAt: remote.updatedAt,
        };
        this.saveLocalSnapshot(snapshot);
        return snapshot;
      }
    } catch (err) {
      console.warn('[OperatorAccessService] Erro ao buscar histórico remoto:', err);
    }
    return this.getLocalSnapshot();
  }

  async recordAccessEvent(
    user: User,
    event: OperatorAccessEventType
  ): Promise<void> {
    if (!isOperatorTrackable(user)) return;

    // Evita flood de session_restore em reloads rápidos (mínimo 15 minutos entre restaurações do mesmo usuário)
    if (event === 'session_restore') {
      const nowMs = Date.now();
      const prevMs = this.lastSessionLogTime[user.id] || 0;
      if (nowMs - prevMs < 15 * 60 * 1000) {
        return;
      }
      this.lastSessionLogTime[user.id] = nowMs;
    }

    const nowIso = new Date().toISOString();
    const newEntry: OperatorAccessLog = {
      id: `acc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      userId: user.id,
      userName: user.name || 'Operador',
      userEmail: user.email || '',
      userProfile: user.profile,
      branchId: user.branchId || user.filialId,
      event,
      timestamp: nowIso,
      deviceType: detectDeviceType(),
    };

    try {
      const current = await this.fetchRemoteSnapshot();
      const updatedLogs = [newEntry, ...current.logs].slice(0, MAX_ACCESS_LOGS);
      const updatedLastSeen = {
        ...current.lastSeenMap,
        [user.id]: nowIso,
      };
      const nextSnapshot: OperatorAccessSnapshot = {
        logs: updatedLogs,
        lastSeenMap: updatedLastSeen,
        updatedAt: nowIso,
      };

      this.saveLocalSnapshot(nextSnapshot);

      await supabase.from('profile_permissions').upsert({
        id: SUPABASE_OPERATOR_ACCESS_RECORD_ID,
        permissions: nextSnapshot,
      });

      const ch = supabase.channel(OPERATOR_ACCESS_SYNC_CHANNEL);
      ch.send({
        type: 'broadcast',
        event: 'access_log_updated',
        payload: { userId: user.id, event, timestamp: nowIso },
      }).catch(() => {});
    } catch (err) {
      console.warn('[OperatorAccessService] Falha ao gravar acesso:', err);
    }
  }

  async updateLastSeen(userId: string): Promise<void> {
    if (!userId) return;
    try {
      const nowIso = new Date().toISOString();
      const current = await this.fetchRemoteSnapshot();
      const nextSnapshot: OperatorAccessSnapshot = {
        ...current,
        lastSeenMap: {
          ...current.lastSeenMap,
          [userId]: nowIso,
        },
        updatedAt: nowIso,
      };
      this.saveLocalSnapshot(nextSnapshot);
      await supabase.from('profile_permissions').upsert({
        id: SUPABASE_OPERATOR_ACCESS_RECORD_ID,
        permissions: nextSnapshot,
      });
    } catch {}
  }

  getDeviceType(): 'Desktop' | 'Mobile' {
    return detectDeviceType();
  }
}

export const operatorAccessService = new OperatorAccessService();
