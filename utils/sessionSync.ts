import type { User } from '../types';

export const SESSION_HANDOFF_KEY = 'transcunha_session_handoff';
export const SESSION_SYNC_CHANNEL = 'transcunha_session_sync';
export const SESSION_HANDOFF_TTL_MS = 60_000;

interface SessionHandoffPayload {
  user: User;
  expiresAt: number;
}

export function writeSessionHandoff(user: User | null | undefined): void {
  if (!user || !user.email) return;
  try {
    const payload: SessionHandoffPayload = {
      user,
      expiresAt: Date.now() + SESSION_HANDOFF_TTL_MS,
    };
    localStorage.setItem(SESSION_HANDOFF_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/access errors
  }
}

export function readSessionHandoff(): User | null {
  try {
    const raw = localStorage.getItem(SESSION_HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionHandoffPayload> | null;
    if (!parsed || !parsed.user?.email || typeof parsed.expiresAt !== 'number') {
      localStorage.removeItem(SESSION_HANDOFF_KEY);
      return null;
    }
    if (Date.now() > parsed.expiresAt) {
      localStorage.removeItem(SESSION_HANDOFF_KEY);
      return null;
    }
    return parsed.user;
  } catch {
    try {
      localStorage.removeItem(SESSION_HANDOFF_KEY);
    } catch {}
    return null;
  }
}

export function clearSessionHandoff(): void {
  try {
    localStorage.removeItem(SESSION_HANDOFF_KEY);
  } catch {}
}

export function requestSessionFromOpenTabs(timeoutMs = 1000): Promise<User | null> {
  const handoffUser = readSessionHandoff();
  if (handoffUser?.email) {
    return Promise.resolve(handoffUser);
  }

  if (typeof BroadcastChannel === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise<User | null>((resolve) => {
    let settled = false;
    const channel = new BroadcastChannel(SESSION_SYNC_CHANNEL);
    const timers: number[] = [];

    const finish = (user: User | null) => {
      if (settled) return;
      settled = true;
      timers.forEach((id) => window.clearTimeout(id));
      channel.close();
      resolve(user);
    };

    channel.onmessage = (event) => {
      if (event.data?.type === 'SESSION_RESPONSE' && event.data?.user?.email) {
        finish(event.data.user as User);
      }
    };

    const ping = () => {
      if (!settled) {
        channel.postMessage({ type: 'REQUEST_SESSION' });
      }
    };

    ping();
    timers.push(window.setTimeout(ping, 250));
    timers.push(window.setTimeout(ping, 600));
    timers.push(window.setTimeout(() => finish(readSessionHandoff()), timeoutMs));
  });
}

export function broadcastLogout(): void {
  clearSessionHandoff();
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(SESSION_SYNC_CHANNEL);
    channel.postMessage({ type: 'LOGOUT' });
    channel.close();
  } catch {}
}
