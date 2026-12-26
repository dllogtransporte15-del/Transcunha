import { supabase } from '../supabase';
import type { User } from '../types';
import { UserProfile } from '../types';

export const SUPABASE_OPERATOR_ACCESS_RECORD_ID = 892;
export const OPERATOR_PRESENCE_CHANNEL = 'transcunha_operator_presence_v1';
export const OPERATOR_ACCESS_SYNC_CHANNEL = 'transcunha_operator_access_sync_v1';
const LOCAL_ACCESS_LOGS_KEY = 'transcunha_operator_access_logs_v1';
const MAX_ACCESS_LOGS = 1500;

export type OperatorAccessEventType = 'login' | 'session_restore' | 'logout';
export type AccessUserCategory = 'operator' | 'client' | 'driver';

export interface OperatorAccessLog {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  userProfile: string;
  userCategory?: AccessUserCategory;
  branchId?: string;
  clientId?: string;
  event: OperatorAccessEventType;
  timestamp: string;
  deviceType: 'Desktop' | 'Mobile';
}

export interface OnlineOperatorPresence {
  userId: string;
  name: string;
  email: string;
  profile: string;
  category?: AccessUserCategory;
  branchId?: string;
  clientId?: string;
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

export const getUserAccessCategory = (
  userOrProfile: User | string | null | undefined
): AccessUserCategory => {
  const profile =
    typeof userOrProfile === 'string'
      ? userOrProfile
      : userOrProfile?.profile;
  if (profile === UserProfile.Cliente || String(profile) === 'Cliente') return 'client';
  if (profile === UserProfile.Motorista || String(profile) === 'Motorista') return 'driver';
  return 'operator';
};

export const isOperatorTrackable = (user: User | null | undefined): boolean => {
  if (!user) return false;
  return user.profile !== UserProfile.Motorista && user.profile !== UserProfile.Cliente;
};

export const isUserAccessTrackable = (user: User | null | undefined): boolean => {
  return Boolean(user && user.id);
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

  private mergeSnapshots(a: OperatorAccessSnapshot, b: OperatorAccessSnapshot): OperatorAccessSnapshot {
    const logMap = new Map<string, OperatorAccessLog>();
    for (const l of [...(a.logs || []), ...(b.logs || [])]) {
      if (l && l.id && l.timestamp) {
        logMap.set(l.id, l);
      }
    }
    const mergedLogs = Array.from(logMap.values())
      .sort((x, y) => new Date(y.timestamp).getTime() - new Date(x.timestamp).getTime())
      .slice(0, MAX_ACCESS_LOGS);

    const mergedLastSeen: Record<string, string> = { ...(a.lastSeenMap || {}) };
    for (const [uid, ts] of Object.entries(b.lastSeenMap || {})) {
      if (!ts) continue;
      const existing = mergedLastSeen[uid];
      if (!existing || new Date(ts).getTime() > new Date(existing).getTime()) {
        mergedLastSeen[uid] = ts;
      }
    }

    return {
      logs: mergedLogs,
      lastSeenMap: mergedLastSeen,
      updatedAt: new Date().toISOString(),
    };
  }

  async fetchRemoteSnapshot(): Promise<OperatorAccessSnapshot> {
    const local = this.getLocalSnapshot();
    try {
      const { data, error } = await supabase
        .from('profile_permissions')
        .select('permissions')
        .eq('id', SUPABASE_OPERATOR_ACCESS_RECORD_ID)
        .maybeSingle();

      if (!error && data?.permissions) {
        const remote = data.permissions as OperatorAccessSnapshot;
        const remoteSnap: OperatorAccessSnapshot = {
          logs: Array.isArray(remote.logs) ? remote.logs : [],
          lastSeenMap: remote.lastSeenMap && typeof remote.lastSeenMap === 'object' ? remote.lastSeenMap : {},
          updatedAt: remote.updatedAt,
        };
        this.saveLocalSnapshot(remoteSnap);
        return remoteSnap;
      }
    } catch (err) {
      console.warn('[OperatorAccessService] Erro ao buscar histórico remoto:', err);
    }
    return local;
  }

  async recordAccessEvent(
    user: User,
    event: OperatorAccessEventType
  ): Promise<void> {
    if (!isUserAccessTrackable(user)) return;

    const nowMs = Date.now();
    const cooldownKey = `transcunha_last_session_log_${user.id}`;

    // Evita flood de session_restore em reloads rápidos (mínimo 15 minutos entre restaurações do mesmo usuário)
    if (event === 'session_restore') {
      let prevMs = this.lastSessionLogTime[user.id] || 0;
      try {
        const stored = Number(localStorage.getItem(cooldownKey) || 0);
        if (stored > prevMs) prevMs = stored;
      } catch {}
      if (nowMs - prevMs < 15 * 60 * 1000) {
        await this.updateLastSeen(user.id);
        return;
      }
    }

    this.lastSessionLogTime[user.id] = nowMs;
    try { localStorage.setItem(cooldownKey, String(nowMs)); } catch {}

    const nowIso = new Date(nowMs).toISOString();
    const newEntry: OperatorAccessLog = {
      id: `acc_${nowMs}_${Math.random().toString(36).substring(2, 6)}`,
      userId: user.id,
      userName: user.name || 'Usuário',
      userEmail: user.email || '',
      userProfile: user.profile,
      userCategory: getUserAccessCategory(user),
      branchId: user.branchId || user.filialId,
      clientId: user.clientId,
      event,
      timestamp: nowIso,
      deviceType: detectDeviceType(),
    };

    try {
      const current = await this.fetchRemoteSnapshot();
      const nextSnapshot = this.mergeSnapshots(current, {
        logs: [newEntry],
        lastSeenMap: { [user.id]: nowIso },
        updatedAt: nowIso,
      });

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
      const nextSnapshot = this.mergeSnapshots(current, {
        logs: [],
        lastSeenMap: { [userId]: nowIso },
        updatedAt: nowIso,
      });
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
