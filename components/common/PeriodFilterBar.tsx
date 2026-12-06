import React from 'react';
import { Calendar } from 'lucide-react';
import { StandardPeriodFilter, getStandardPeriodRange } from '../../utils';

export interface PeriodFilterBarProps {
  value: StandardPeriodFilter;
  onChange: (value: StandardPeriodFilter) => void;
  customStartDate?: string;
  customEndDate?: string;
  onCustomStartChange?: (date: string) => void;
  onCustomEndChange?: (date: string) => void;
  startDate?: string | null;
  endDate?: string | null;
  includeAll?: boolean;
  variant?: 'default' | 'dark' | 'compact';
  className?: string;
  extraRight?: React.ReactNode;
}

export const PeriodFilterBar: React.FC<PeriodFilterBarProps> = ({
  value,
  onChange,
  customStartDate = '',
  customEndDate = '',
  onCustomStartChange,
  onCustomEndChange,
  startDate,
  endDate,
  includeAll = false,
  variant = 'default',
  className = '',
  extraRight,
}) => {
  const computed = React.useMemo(
    () => getStandardPeriodRange(value, customStartDate, customEndDate),
    [value, customStartDate, customEndDate]
  );

  const effectiveStart = startDate !== undefined ? startDate : computed.startDate;
  const effectiveEnd = endDate !== undefined ? endDate : computed.endDate;

  const options: { id: StandardPeriodFilter; label: string }[] = [
    ...(includeAll ? [{ id: 'todos' as StandardPeriodFilter, label: 'Todos' }] : []),
    { id: 'ano', label: 'Ano' },
    { id: 'hoje', label: 'Dia' },
    { id: 'semana', label: 'Semana' },
    { id: 'mes', label: 'Mensal' },
    { id: 'mes_anterior', label: 'Mês Anterior' },
    { id: 'personalizado', label: 'Personalizado' },
  ];

  const isDark = variant === 'dark';
  const isCompact = variant === 'compact';

  const containerClass = isDark
    ? 'flex flex-wrap items-center justify-between gap-2.5 bg-white/5 border border-white/10 rounded-2xl px-3.5 py-2.5 backdrop-blur-md'
    : isCompact
    ? 'flex flex-wrap items-center justify-between gap-2.5'
    : 'flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm';

  return (
    <div className={`${containerClass} ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`text-xs font-bold mr-1 flex items-center gap-1 ${
            isDark ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Calendar className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          Período:
        </span>

        {options.map(f => {
          const isActive = value === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => onChange(f.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all duration-150 cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : isDark
                  ? 'bg-white/5 text-slate-300 hover:bg-white/10 border border-white/10'
                  : 'bg-slate-100 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {value === 'personalizado' && onCustomStartChange && onCustomEndChange && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={customStartDate}
              onChange={e => onCustomStartChange(e.target.value)}
              className={
                isDark
                  ? 'px-2.5 py-1 rounded-lg border border-white/15 bg-slate-800/90 text-xs font-semibold text-white'
                  : 'px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200'
              }
            />
            <span className="text-xs text-slate-400">até</span>
            <input
              type="date"
              value={customEndDate}
              onChange={e => onCustomEndChange(e.target.value)}
              className={
                isDark
                  ? 'px-2.5 py-1 rounded-lg border border-white/15 bg-slate-800/90 text-xs font-semibold text-white'
                  : 'px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200'
              }
            />
          </div>
        )}

        <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">
          {effectiveStart && effectiveEnd
            ? `${effectiveStart} → ${effectiveEnd}`
            : effectiveStart
            ? `${effectiveStart} → ...`
            : effectiveEnd
            ? `... → ${effectiveEnd}`
            : 'Todo o período'}
        </span>

        {extraRight}
      </div>
    </div>
  );
};
