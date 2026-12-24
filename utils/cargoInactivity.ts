import { CargoStatus, type Cargo, type HistoryLog } from '../types';

/**
 * Quantidade máxima de dias sem adição de programação antes de finalizar a carga automaticamente.
 */
export const CARGO_INACTIVITY_LIMIT_DAYS = 30;

/**
 * A partir de quantos dias sem programação exibir alerta visual preventivo no card da carga.
 */
export const CARGO_INACTIVITY_WARNING_DAYS = 20;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type CargoInactivitySource =
  | 'schedule'
  | 'history_schedule'
  | 'reactivation'
  | 'created_at'
  | 'none';

export interface CargoInactivityInfo {
  /** True quando a carga ainda está aberta/suspensa e já completou >= 30 dias sem programação */
  isInactiveExpired: boolean;
  /** True quando está entre 20 e 29 dias sem programação (alerta preventivo) */
  isNearExpiration: boolean;
  /** Dias completos decorridos desde a última atividade de programação/criação/reativação */
  daysWithoutSchedule: number;
  /** Dias restantes até completar os 30 dias */
  daysRemaining: number;
  /** Data de referência utilizada no cálculo */
  lastActivityDate: Date | null;
  /** Origem da data de referência */
  lastActivitySource: CargoInactivitySource;
  /** Data formatada em DD/MM/AAAA */
  lastActivityLabel: string;
  /** Se a carga foi finalizada automaticamente por inatividade, retorna o log correspondente */
  autoClosedByInactivityLog?: HistoryLog;
}

const normalizeText = (text?: string): string =>
  (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const parseLocalEndOfDay = (ymd?: string): number | null => {
  if (!ymd || typeof ymd !== 'string') return null;
  const match = ymd.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || !month || !day) return null;
  const dt = new Date(year, month - 1, day, 23, 59, 59, 999);
  return isNaN(dt.getTime()) ? null : dt.getTime();
};

const parseIsoTimestamp = (iso?: string): number | null => {
  if (!iso || typeof iso !== 'string') return null;
  const parsed = Date.parse(iso);
  return isNaN(parsed) ? null : parsed;
};

const formatDateBr = (date: Date | null): string => {
  if (!date || isNaN(date.getTime())) return '-';
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
};

/**
 * Avalia a inatividade de uma carga com base na ausência de programação diária.
 *
 * Considera como referência mais recente:
 * 1. A última data cadastrada em `dailySchedule` (fim do dia local)
 * 2. O último log de adição/atualização de programação (`Agenda Diária` / `Programação`) em `history`
 * 3. O último log de reativação manual (`Carga reativada`) em `history` (evita refechamento imediato)
 * 4. A data de criação da carga (`createdAt`)
 */
export function evaluateCargoInactivity(cargo: Cargo, now: Date = new Date()): CargoInactivityInfo {
  const candidates: Array<{ timeMs: number; source: CargoInactivitySource }> = [];

  // 1. Data de criação da carga
  const createdMs = parseIsoTimestamp(cargo.createdAt);
  if (createdMs !== null) {
    candidates.push({ timeMs: createdMs, source: 'created_at' });
  }

  // 2. Maior data presente na programação diária (dailySchedule)
  if (Array.isArray(cargo.dailySchedule) && cargo.dailySchedule.length > 0) {
    let maxScheduleMs: number | null = null;
    for (const entry of cargo.dailySchedule) {
      const ms = parseLocalEndOfDay(entry?.date);
      if (ms !== null && (maxScheduleMs === null || ms > maxScheduleMs)) {
        maxScheduleMs = ms;
      }
    }
    if (maxScheduleMs !== null) {
      candidates.push({ timeMs: maxScheduleMs, source: 'schedule' });
    }
  }

  // 3. Logs relevantes no histórico (adição/atualização de programação e reativação manual)
  let autoClosedByInactivityLog: HistoryLog | undefined;
  if (Array.isArray(cargo.history) && cargo.history.length > 0) {
    for (const log of cargo.history) {
      const descNorm = normalizeText(log?.description);
      if (!descNorm) continue;

      if (
        descNorm.includes('finalizada automaticamente por inatividade') ||
        (descNorm.includes('finalizada automaticamente') && descNorm.includes('30 dias'))
      ) {
        autoClosedByInactivityLog = log;
        continue;
      }

      const logMs = parseIsoTimestamp(log.timestamp);
      if (logMs === null) continue;

      if (descNorm.includes('carga reativada') || descNorm.includes('reativada por')) {
        candidates.push({ timeMs: logMs, source: 'reactivation' });
        continue;
      }

      const isScheduleLog =
        descNorm.includes('agenda diaria') ||
        descNorm.includes('programacao') ||
        descNorm.includes('dailyschedule');
      const clearedToEmpty = /para\s+"vazio"/.test(descNorm);

      if (isScheduleLog && !clearedToEmpty) {
        candidates.push({ timeMs: logMs, source: 'history_schedule' });
      }
    }
  }

  if (candidates.length === 0) {
    return {
      isInactiveExpired: false,
      isNearExpiration: false,
      daysWithoutSchedule: 0,
      daysRemaining: CARGO_INACTIVITY_LIMIT_DAYS,
      lastActivityDate: null,
      lastActivitySource: 'none',
      lastActivityLabel: '-',
      autoClosedByInactivityLog,
    };
  }

  // Seleciona a atividade mais recente
  const latest = candidates.reduce((best, cur) => (cur.timeMs > best.timeMs ? cur : best));
  const lastActivityDate = new Date(latest.timeMs);
  const diffMs = now.getTime() - latest.timeMs;

  const daysWithoutSchedule = diffMs <= 0 ? 0 : Math.floor(diffMs / MS_PER_DAY);
  const daysRemaining = Math.max(0, CARGO_INACTIVITY_LIMIT_DAYS - daysWithoutSchedule);
  const isClosed = cargo.status === CargoStatus.Fechada;

  return {
    isInactiveExpired: !isClosed && daysWithoutSchedule >= CARGO_INACTIVITY_LIMIT_DAYS,
    isNearExpiration:
      !isClosed &&
      daysWithoutSchedule >= CARGO_INACTIVITY_WARNING_DAYS &&
      daysWithoutSchedule < CARGO_INACTIVITY_LIMIT_DAYS,
    daysWithoutSchedule,
    daysRemaining,
    lastActivityDate,
    lastActivitySource: latest.source,
    lastActivityLabel: formatDateBr(lastActivityDate),
    autoClosedByInactivityLog,
  };
}

/**
 * Filtra todas as cargas ativas/suspensas que atingiram 30 dias sem adição de programação.
 */
export function findCargosExpiredByInactivity(
  cargos: Cargo[],
  now: Date = new Date()
): Array<{ cargo: Cargo; info: CargoInactivityInfo }> {
  const expired: Array<{ cargo: Cargo; info: CargoInactivityInfo }> = [];
  for (const cargo of cargos) {
    if (!cargo || !cargo.id || cargo.id.startsWith('DEMO-')) continue;
    if (cargo.status === CargoStatus.Fechada) continue;
    const info = evaluateCargoInactivity(cargo, now);
    if (info.isInactiveExpired) {
      expired.push({ cargo, info });
    }
  }
  return expired;
}
