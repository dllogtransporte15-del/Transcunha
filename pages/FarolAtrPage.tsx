import React, { useCallback, useEffect, useRef } from 'react';
import { LogOut } from 'lucide-react';
import { isDeveloperUser } from '../auth';
import { fetchLatestFarolAtrBaseWithStatus, saveLatestFarolAtrBase } from '../services/farolAtrService';
import type { User } from '../types';

// Cache-busting para evitar versões antigas em cache do navegador/Service Worker.
const FAROL_IFRAME_SRC = '/farol-atr/index.html?v=1.0.0';

interface FarolAtrPageProps {
  currentUser?: User | null;
  onLogout?: () => void;
  showLogoutButton?: boolean;
}

const FarolAtrPage: React.FC<FarolAtrPageProps> = ({
  currentUser,
  onLogout,
  showLogoutButton = false,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const isDev = isDeveloperUser(currentUser);

  const pushUserContextToIframe = useCallback(() => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow || !currentUser || !isDev) return;

    targetWindow.postMessage(
      {
        type: 'FAROL_ATR_USER_CONTEXT',
        payload: {
          id: currentUser.id,
          name: currentUser.name,
          email: currentUser.email,
          profile: currentUser.profile,
          isEmbarcadorOnly: false,
          canManageUsers: false,
        },
      },
      window.location.origin
    );
  }, [currentUser, isDev]);

  const pushLatestBaseToIframe = useCallback(async () => {
    if (!isDev) return;
    pushUserContextToIframe();

    const { data: remoteBase, error } = await fetchLatestFarolAtrBaseWithStatus();
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;

    if (remoteBase) {
      targetWindow.postMessage(
        { type: 'FAROL_ATR_LOAD_REMOTE_BASE', payload: remoteBase },
        window.location.origin
      );
    } else {
      targetWindow.postMessage(
        {
          type: 'FAROL_ATR_SYNC_STATUS',
          phase: 'load',
          ok: !error,
          empty: !error,
          error,
        },
        window.location.origin
      );
    }
  }, [isDev, pushUserContextToIframe]);

  useEffect(() => {
    pushUserContextToIframe();
  }, [pushUserContextToIframe]);

  useEffect(() => {
    if (!isDev) return;

    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin || !event.data) return;

      if (event.data.type === 'FAROL_ATR_REQUEST_REMOTE_BASE') {
        await pushLatestBaseToIframe();
      } else if (event.data.type === 'FAROL_ATR_BASE_UPLOADED' && event.data.payload?.rows?.length) {
        const res = await saveLatestFarolAtrBase(event.data.payload, currentUser);
        iframeRef.current?.contentWindow?.postMessage(
          {
            type: 'FAROL_ATR_SYNC_STATUS',
            phase: 'save',
            ok: res.ok,
            error: res.error,
          },
          window.location.origin
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [currentUser, isDev, pushLatestBaseToIframe]);

  if (!isDev) {
    return null;
  }

  return (
    <div className="relative flex flex-col flex-1 w-full h-full min-h-[calc(100vh-5rem)] bg-[#0c120f]">
      <iframe
        ref={iframeRef}
        src={FAROL_IFRAME_SRC}
        title="Farol ATR"
        onLoad={pushLatestBaseToIframe}
        className="w-full h-full flex-1 border-0 bg-[#0c120f]"
        allow="fullscreen; clipboard-read; clipboard-write"
      />
      {showLogoutButton && onLogout && (
        <button
          type="button"
          onClick={onLogout}
          title="Sair do Farol ATR"
          className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-50 inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 rounded-full text-[11px] sm:text-xs font-bold bg-[#163f18]/90 hover:bg-[#163f18] text-white border border-[#f7941d]/60 shadow-lg opacity-80 hover:opacity-100 transition-all cursor-pointer backdrop-blur-sm"
        >
          <LogOut className="w-3.5 h-3.5 text-[#f7941d]" />
          <span>Sair</span>
        </button>
      )}
    </div>
  );
};

export default FarolAtrPage;
