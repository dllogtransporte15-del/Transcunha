import React from 'react';
import { FlaskConical, FileText, Package, Truck, Zap, RotateCcw } from 'lucide-react';

interface DemoSandboxBarProps {
  demoCounts: {
    contracts: number;
    cargos: number;
    shipments: number;
  };
  onQuickCreateContract: () => void;
  onQuickCreateCargo: () => void;
  onQuickCreateShipment: () => void;
  onQuickCreateFullFlow: () => void;
  onResetDemoData: () => void;
}

export const DemoSandboxBar: React.FC<DemoSandboxBarProps> = ({
  demoCounts,
  onQuickCreateContract,
  onQuickCreateCargo,
  onQuickCreateShipment,
  onQuickCreateFullFlow,
  onResetDemoData,
}) => {
  const totalDemoItems = demoCounts.contracts + demoCounts.cargos + demoCounts.shipments;

  return (
    <div className="relative z-30 bg-gradient-to-r from-violet-950 via-indigo-950 to-slate-900 border-b border-violet-500/40 px-4 py-2 text-white shadow-md">
      <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5">
        {/* Identificação do Ambiente Sandbox */}
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-500/25 border border-violet-400/50 text-[11px] font-black tracking-wide uppercase text-violet-200 shrink-0">
            <FlaskConical className="w-3.5 h-3.5 text-amber-300" />
            Ambiente de Teste & Demonstração
          </span>
          <span className="text-[11px] text-slate-300 hidden xl:inline truncate">
            Tudo o que você criar ou alterar funciona só nesta sessão e <strong>não fica salvo</strong> ao sair.
          </span>
        </div>

        {/* Botões de Geração em 1 Clique */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onQuickCreateContract}
            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
            title="Cria um contrato fictício com saldo e calendário de cadência em 1 clique"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>+ Contrato</span>
          </button>

          <button
            type="button"
            onClick={onQuickCreateCargo}
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
            title="Cria uma carga fictícia (vinculada ao último contrato teste, se houver) em 1 clique"
          >
            <Package className="w-3.5 h-3.5" />
            <span>+ Carga</span>
          </button>

          <button
            type="button"
            onClick={onQuickCreateShipment}
            className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
            title="Cria um embarque fictício completo na última carga teste em 1 clique"
          >
            <Truck className="w-3.5 h-3.5" />
            <span>+ Embarque</span>
          </button>

          <button
            type="button"
            onClick={onQuickCreateFullFlow}
            className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-fuchsia-600 to-violet-600 hover:from-fuchsia-500 hover:to-violet-500 text-white text-[11px] font-black inline-flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
            title="Cria em 1 clique: Contrato + Carga + 3 Embarques (Entregue, Carregado e Para Carregar) para demonstrar o Dashboard"
          >
            <Zap className="w-3.5 h-3.5 text-amber-300" />
            <span>Fluxo Completo (1 clique)</span>
          </button>

          {totalDemoItems > 0 && (
            <button
              type="button"
              onClick={onResetDemoData}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-red-500/30 border border-white/15 text-slate-200 hover:text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Limpa todos os registros fictícios criados nesta sessão"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Limpar ({totalDemoItems})</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
