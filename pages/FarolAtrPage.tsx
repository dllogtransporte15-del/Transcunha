import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { LogOut } from 'lucide-react';
import { isDeveloperUser } from '../auth';
import { fetchLatestFarolAtrBaseWithStatus, saveLatestFarolAtrBase } from '../services/farolAtrService';
import { buildTranscunhaFarolAtrPayload } from '../utils/farolAtrAdapter';
import type { StayRecord } from '../utils/toolStorage';
import type {
  Branch,
  Cargo,
  Client,
  Driver,
  Owner,
  Product,
  Shipment,
  User,
  Vehicle,
} from '../types';

// Cache-busting para evitar HTML antigo preso em cache/Service Worker
const FAROL_IFRAME_SRC = '/farol-atr/index.html?v=transcunha-4';

interface FarolAtrPageProps {
  currentUser?: User | null;
  companyLogo?: string | null;
  shipments?: Shipment[];
  cargos?: Cargo[];
  clients?: Client[];
  products?: Product[];
  drivers?: Driver[];
  vehicles?: Vehicle[];
  owners?: Owner[];
  users?: User[];
  branches?: Branch[];
  stays?: StayRecord[];
  onLogout?: () => void;
  showLogoutButton?: boolean;
}

const FarolAtrPage: React.FC<FarolAtrPageProps> = ({
  currentUser,
  companyLogo = null,
  shipments = [],
  cargos = [],
  clients = [],
  products = [],
  drivers = [],
  vehicles = [],
  owners = [],
  users = [],
  branches = [],
  stays = [],
  onLogout,
  showLogoutButton = false,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const iframeLoadedRef = useRef(false);
  const hasManualOverrideRef = useRef(false);
  const hasAccess = isDeveloperUser(currentUser);

  const transcunhaPayload = useMemo(
    () =>
      buildTranscunhaFarolAtrPayload({
        shipments,
        cargos,
        clients,
        products,
        drivers,
        vehicles,
        owners,
        users,
        branches,
        stays,
      }),
    [shipments, cargos, clients, products, drivers, vehicles, owners, users, branches, stays]
  );

  const pushUserContextToIframe = useCallback(() => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow || !currentUser || !hasAccess) return;

    targetWindow.postMessage(
      {
        type: 'FAROL_ATR_USER_CONTEXT',
        payload: {
          id: currentUser.id,
          name: currentUser.name,
          email: currentUser.email,
          profile: currentUser.profile,
          companyLogo: companyLogo || null,
          isEmbarcadorOnly: false,
          canManageUsers: false,
        },
      },
      window.location.origin
    );
  }, [currentUser, companyLogo, hasAccess]);

  const pushLatestBaseToIframe = useCallback(async () => {
    if (!hasAccess) return;
    pushUserContextToIframe();

    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;

    // Prioriza os dados reais ao vivo do sistema Transcunha (embarques, faturamento, cargas, clientes, etc.)
    if (transcunhaPayload.rows.length > 0 && !hasManualOverrideRef.current) {
      targetWindow.postMessage(
        {
          type: 'FAROL_ATR_LOAD_REMOTE_BASE',
          payload: {
            ...transcunhaPayload,
            force: true,
          },
        },
        window.location.origin
      );
      return;
    }

    // Fallback: busca base ATUA sincronizada no Supabase se não houver embarques carregados
    const { data: remoteBase, error } = await fetchLatestFarolAtrBaseWithStatus();
    if (!iframeRef.current?.contentWindow) return;

    if (remoteBase) {
      iframeRef.current.contentWindow.postMessage(
        { type: 'FAROL_ATR_LOAD_REMOTE_BASE', payload: remoteBase },
        window.location.origin
      );
    } else {
      iframeRef.current.contentWindow.postMessage(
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
  }, [hasAccess, pushUserContextToIframe, transcunhaPayload]);

  useEffect(() => {
    pushUserContextToIframe();
  }, [pushUserContextToIframe]);

  // Atualiza automaticamente o Farol ATR quando os dados do sistema Transcunha forem carregados/alterados
  useEffect(() => {
    if (iframeLoadedRef.current && hasAccess && transcunhaPayload.rows.length > 0 && !hasManualOverrideRef.current) {
      pushLatestBaseToIframe();
    }
  }, [hasAccess, transcunhaPayload, pushLatestBaseToIframe]);

  useEffect(() => {
    if (!hasAccess) return;

    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin || !event.data) return;

      if (event.data.type === 'FAROL_ATR_REQUEST_REMOTE_BASE') {
        iframeLoadedRef.current = true;
        await pushLatestBaseToIframe();
      } else if (event.data.type === 'FAROL_ATR_BASE_UPLOADED' && event.data.payload?.rows?.length) {
        hasManualOverrideRef.current = true;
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
  }, [currentUser, hasAccess, pushLatestBaseToIframe]);

  if (!hasAccess) {
    return null;
  }

  return (
    <div className="relative flex flex-col flex-1 w-full h-full bg-[#070c18]">
      <iframe
        ref={iframeRef}
        src={FAROL_IFRAME_SRC}
        title="Farol ATR"
        onLoad={() => {
          iframeLoadedRef.current = true;
          pushLatestBaseToIframe();
        }}
        className="w-full h-full flex-1 border-0 bg-[#070c18]"
        allow="fullscreen; clipboard-read; clipboard-write"
      />
      {showLogoutButton && onLogout && (
        <button
          type="button"
          onClick={onLogout}
          title="Sair do Farol ATR"
          className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-50 inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 rounded-full text-[11px] sm:text-xs font-bold bg-[#0b1328]/90 hover:bg-[#0B66E4] text-white border border-sky-400/60 shadow-lg opacity-80 hover:opacity-100 transition-all cursor-pointer backdrop-blur-sm"
        >
          <LogOut className="w-3.5 h-3.5 text-sky-400" />
          <span>Sair</span>
        </button>
      )}
    </div>
  );
};

export default FarolAtrPage;
