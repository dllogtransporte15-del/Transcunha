import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle } from 'lucide-react';

export interface CalcInfoItem {
  label: string;
  value: string;
  sign?: '+' | '-' | '=' | 'info';
  highlight?: 'emerald' | 'rose' | 'amber' | 'cyan' | 'indigo' | 'slate';
}

export interface CalcInfoTooltipProps {
  /** Título curto do popover (padrão: "Composição do Cálculo") */
  title?: string;
  /** Fórmula matemática ou regra principal em destaque */
  formula: string;
  /** Explicação da regra de negócio (quais status/registros entram ou ficam de fora) */
  description?: string;
  /** Memória de cálculo detalhada com valores parciais formatados em R$ / % */
  items?: CalcInfoItem[];
  /**
   * Posicionamento do ícone circular `!`:
   * - 'top-right' / 'top-left': posiciona absolutamente no canto superior do card (requer `relative` no card pai).
   * - 'inline': renderiza inline (útil em cabeçalhos compactos onde o canto já está ocupado).
   */
  placement?: 'top-right' | 'top-left' | 'inline';
  /** Tom visual do ícone para contraste sobre cards claros ou escuros */
  tone?: 'auto' | 'dark' | 'light';
  /** Classe extra opcional para ajuste fino de margem/posição */
  className?: string;
}

const VALUE_COLOR_MAP: Record<NonNullable<CalcInfoItem['highlight']>, string> = {
  emerald: 'text-emerald-300',
  rose: 'text-rose-300',
  amber: 'text-amber-300',
  cyan: 'text-cyan-300',
  indigo: 'text-indigo-300',
  slate: 'text-slate-200',
};

const SIGN_COLOR_MAP: Record<NonNullable<CalcInfoItem['sign']>, string> = {
  '+': 'text-emerald-400',
  '-': 'text-rose-400',
  '=': 'text-indigo-300',
  info: 'text-slate-400',
};

/**
 * Ícone discreto de exclamação em círculo (`!`) para cards e totalizadores calculados.
 * Renderiza o popover via React Portal (`document.body`) com coordenadas fixas e clamping
 * automático na viewport para NUNCA vazar da tela nem ser cortado por `overflow-hidden`.
 */
export const CalcInfoTooltip: React.FC<CalcInfoTooltipProps> = ({
  title = 'Composição do Cálculo',
  formula,
  description,
  items,
  placement = 'top-right',
  tone = 'auto',
  className = '',
}) => {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; openAbove: boolean }>({
    top: 0,
    left: 0,
    openAbove: false,
  });

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const popWidth = Math.min(340, window.innerWidth - 24);
    const popHeight = popoverRef.current?.offsetHeight || 190;
    const gap = 8;

    const spaceBelow = window.innerHeight - rect.bottom;
    const openAbove = spaceBelow < popHeight + gap + 12 && rect.top > popHeight + gap + 12;

    const rawTop = openAbove ? rect.top - popHeight - gap : rect.bottom + gap;
    const clampedTop = Math.max(12, Math.min(rawTop, window.innerHeight - popHeight - 12));

    // Alinha horizontalmente perto do gatilho sem vazar à esquerda ou à direita
    const preferLeft = rect.left + rect.width / 2 - popWidth / 2;
    const clampedLeft = Math.max(12, Math.min(preferLeft, window.innerWidth - popWidth - 12));

    setCoords({ top: clampedTop, left: clampedLeft, openAbove });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    const handleReposition = () => updatePosition();
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [isOpen, updatePosition]);

  const placementClass =
    placement === 'top-right'
      ? 'absolute top-2 right-2 z-20'
      : placement === 'top-left'
      ? 'absolute top-2 left-2 z-20'
      : 'inline-flex align-middle';

  const toneClass =
    tone === 'dark'
      ? 'text-indigo-200/75 hover:text-white hover:bg-white/15 border-white/15 bg-white/5'
      : tone === 'light'
      ? 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 border-slate-200/80 bg-white/80'
      : 'text-slate-400 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300 hover:bg-indigo-500/15 border-slate-300/60 dark:border-slate-600/60 bg-slate-100/70 dark:bg-slate-800/70';

  return (
    <>
      <span
        ref={triggerRef}
        role="button"
        tabIndex={0}
        aria-label={title}
        onMouseEnter={() => setIsOpen(true)}
        onMouseLeave={() => setIsOpen(false)}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsOpen(prev => !prev);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            setIsOpen(prev => !prev);
          }
        }}
        className={`${placementClass} w-5 h-5 rounded-full border flex items-center justify-center transition-all cursor-help shrink-0 focus:outline-none focus:ring-2 focus:ring-indigo-400/60 ${toneClass} ${className}`}
      >
        <AlertCircle className="w-3.5 h-3.5" strokeWidth={2.25} />
      </span>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="tooltip"
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: 'min(340px, calc(100vw - 24px))',
              zIndex: 9999,
            }}
            className="pointer-events-none rounded-2xl bg-slate-950/95 text-slate-100 border border-indigo-400/35 shadow-2xl shadow-black/50 backdrop-blur-md p-3.5 space-y-2.5 text-left animate-in fade-in duration-100"
          >
            {/* Cabeçalho */}
            <div className="flex items-center gap-1.5 border-b border-white/10 pb-2">
              <AlertCircle className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="text-[11px] font-black uppercase tracking-wider text-indigo-200 leading-tight">
                {title}
              </span>
            </div>

            {/* Fórmula em Destaque */}
            <div className="px-2.5 py-2 rounded-xl bg-indigo-500/15 border border-indigo-400/30 text-[11px] font-mono font-bold text-indigo-100 leading-snug break-words">
              {formula}
            </div>

            {/* Memória de Cálculo (Valores Parciais) */}
            {Array.isArray(items) && items.length > 0 && (
              <div className="space-y-1 pt-0.5">
                {items.map((item, idx) => {
                  const isTotal = item.sign === '=';
                  const valColor = item.highlight
                    ? VALUE_COLOR_MAP[item.highlight]
                    : isTotal
                    ? 'text-white font-black'
                    : 'text-slate-100';
                  return (
                    <div
                      key={`${item.label}_${idx}`}
                      className={`flex items-baseline justify-between gap-2 text-[11px] ${
                        isTotal ? 'pt-1.5 mt-1 border-t border-white/15 font-bold' : ''
                      }`}
                    >
                      <span className="text-slate-300 flex items-center gap-1 min-w-0 truncate">
                        {item.sign && (
                          <span className={`font-mono font-black shrink-0 ${SIGN_COLOR_MAP[item.sign]}`}>
                            {item.sign === 'info' ? '•' : item.sign}
                          </span>
                        )}
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className={`font-mono font-bold shrink-0 ${valColor}`}>{item.value}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Regra de Negócio / Observação */}
            {description && (
              <p className="text-[10.5px] leading-relaxed text-slate-300/90 pt-1 border-t border-white/10">
                {description}
              </p>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
