import type { RecurrenceConfig, RecurrenceRule } from '../database/types';

/**
 * Utilitários de datas locais estritas (YYYY-MM-DD e HH:mm).
 * REGRA CRÍTICA: Jamais utilizar Date.prototype.toISOString() para extrair datas locais,
 * evitando deslocamentos de dia causados pela conversão para UTC.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function isValidDateStr(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isValidTimeStr(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatLocalTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function getTodayStr(): string {
  return formatLocalDate(new Date());
}

export function getNowTimeStr(): string {
  return formatLocalTime(new Date());
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(dateStr: string, days: number): string {
  const dt = parseLocalDate(dateStr);
  dt.setDate(dt.getDate() + days);
  return formatLocalDate(dt);
}

export function addMonthsLocal(dateStr: string, months: number): string {
  const dt = parseLocalDate(dateStr);
  const origDay = dt.getDate();
  dt.setDate(1);
  dt.setMonth(dt.getMonth() + months);
  const lastDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  dt.setDate(Math.min(origDay, lastDay));
  return formatLocalDate(dt);
}

export function addYearsLocal(dateStr: string, years: number): string {
  return addMonthsLocal(dateStr, years * 12);
}

export function compareDateStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function isDateOverdue(dateStr: string, timeStr?: string): boolean {
  const today = getTodayStr();
  if (dateStr < today) return true;
  if (dateStr === today && timeStr && isValidTimeStr(timeStr)) {
    return timeStr < getNowTimeStr();
  }
  return false;
}

export function getGreetingByHour(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return 'Bom dia, Senhor Igor';
  if (hour >= 12 && hour < 18) return 'Boa tarde, Senhor Igor';
  return 'Boa noite, Senhor Igor';
}

const WEEKDAYS_FULL = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const MONTHS_FULL = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export function formatHeaderDatePtBr(now: Date = new Date()): string {
  const weekday = WEEKDAYS_FULL[now.getDay()];
  const day = now.getDate();
  const month = MONTHS_FULL[now.getMonth()];
  return `${weekday}, ${day} de ${month}`;
}

export function formatShortDatePtBr(dateStr: string): string {
  if (!isValidDateStr(dateStr)) return dateStr;
  const today = getTodayStr();
  if (dateStr === today) return 'Hoje';
  if (dateStr === addDays(today, 1)) return 'Amanhã';
  if (dateStr === addDays(today, -1)) return 'Ontem';
  const dt = parseLocalDate(dateStr);
  return `${pad2(dt.getDate())} ${MONTHS_SHORT[dt.getMonth()]}`;
}

export function formatFullDatePtBr(dateStr: string): string {
  if (!isValidDateStr(dateStr)) return dateStr;
  const dt = parseLocalDate(dateStr);
  return `${WEEKDAYS_SHORT[dt.getDay()]}, ${pad2(dt.getDate())} de ${MONTHS_FULL[dt.getMonth()]} de ${dt.getFullYear()}`;
}

export function formatMonthYearPtBr(year: number, monthIndex: number): string {
  const label = MONTHS_FULL[monthIndex] || '';
  return `${label.charAt(0).toUpperCase()}${label.slice(1)} de ${year}`;
}

export function getWeekdayLabels(): string[] {
  return WEEKDAYS_SHORT;
}

export function getMonthGridDays(year: number, monthIndex: number): Array<{ dateStr: string; day: number; inMonth: boolean }> {
  const firstOfMonth = new Date(year, monthIndex, 1);
  const startDow = firstOfMonth.getDay();
  const startDate = new Date(year, monthIndex, 1 - startDow);

  const cells: Array<{ dateStr: string; day: number; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i += 1) {
    const dt = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
    cells.push({
      dateStr: formatLocalDate(dt),
      day: dt.getDate(),
      inMonth: dt.getMonth() === monthIndex,
    });
  }
  return cells;
}

export function getWeekDays(anchorDateStr: string): Array<{ dateStr: string; weekdayShort: string; day: number }> {
  const dt = parseLocalDate(anchorDateStr);
  const dow = dt.getDay();
  const sunday = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - dow);

  const days: Array<{ dateStr: string; weekdayShort: string; day: number }> = [];
  for (let i = 0; i < 7; i += 1) {
    const cur = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + i);
    days.push({
      dateStr: formatLocalDate(cur),
      weekdayShort: WEEKDAYS_SHORT[cur.getDay()],
      day: cur.getDate(),
    });
  }
  return days;
}

export function timeToMinutes(timeStr?: string): number | null {
  if (!timeStr || !isValidTimeStr(timeStr)) return null;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

export function doTimeRangesOverlap(
  startA: string | undefined,
  endA: string | undefined,
  startB: string | undefined,
  endB: string | undefined
): boolean {
  const sA = timeToMinutes(startA);
  const sB = timeToMinutes(startB);
  if (sA === null || sB === null) return false;
  const eA = timeToMinutes(endA) ?? sA + 60;
  const eB = timeToMinutes(endB) ?? sB + 60;
  const normalizedEndA = eA > sA ? eA : sA + 30;
  const normalizedEndB = eB > sB ? eB : sB + 30;
  return sA < normalizedEndB && sB < normalizedEndA;
}

export function normalizeRecurrenceConfig(
  rule: RecurrenceRule,
  config?: RecurrenceConfig
): RecurrenceConfig {
  if (config && config.frequency) {
    return config;
  }
  switch (rule) {
    case 'Diária':
      return { frequency: 'daily' };
    case 'Dias úteis':
      return { frequency: 'weekly', weekdays: [1, 2, 3, 4, 5] };
    case 'Semanal':
      return { frequency: 'weekly', weekdays: [] };
    case 'Quinzenal':
      return { frequency: 'biweekly', interval: 2, weekdays: [] };
    case 'Mensal':
      return { frequency: 'monthly' };
    case 'Anual':
      return { frequency: 'yearly' };
    case 'Personalizada':
      return { frequency: 'custom', interval: 2, unit: 'weeks' };
    default:
      return { frequency: 'none' };
  }
}

export function formatRecurrenceSummary(rule: RecurrenceRule, config?: RecurrenceConfig): string {
  const cfg = normalizeRecurrenceConfig(rule, config);
  if (cfg.frequency === 'none') return 'Não repetir';
  if (cfg.frequency === 'daily') return 'Diariamente';
  if (cfg.frequency === 'monthly') {
    if (cfg.dayOfMonth && cfg.dayOfMonth >= 1 && cfg.dayOfMonth <= 31) {
      return `Mensal (todo dia ${cfg.dayOfMonth})`;
    }
    return 'Mensalmente';
  }
  if (cfg.frequency === 'yearly') return 'Anualmente';
  if (cfg.frequency === 'biweekly') {
    const days = [...new Set(cfg.weekdays || [])].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
    return days.length > 0
      ? `A cada 2 semanas (${days.map((d) => WEEKDAYS_SHORT[d]).join(', ')})`
      : 'A cada 2 semanas';
  }
  if (cfg.frequency === 'weekly') {
    const interval = Math.max(1, Math.trunc(cfg.interval || 1));
    const days = [...new Set(cfg.weekdays || [])].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
    if (interval > 1) {
      return days.length > 0
        ? `A cada ${interval} semanas (${days.map((d) => WEEKDAYS_SHORT[d]).join(', ')})`
        : `A cada ${interval} semanas`;
    }
    if (days.length === 0) return 'Semanalmente';
    if (days.length === 5 && days.join(',') === '1,2,3,4,5') return 'Dias úteis';
    return `Semanal (${days.map((d) => WEEKDAYS_SHORT[d]).join(', ')})`;
  }
  if (cfg.frequency === 'custom') {
    const interval = Math.max(1, Math.trunc(cfg.interval || 1));
    const unit = cfg.unit || 'days';
    if (unit === 'weeks') {
      const days = [...new Set(cfg.weekdays || [])].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
      const base = interval === 1 ? 'Toda semana' : `A cada ${interval} semanas`;
      return days.length > 0 ? `${base} (${days.map((d) => WEEKDAYS_SHORT[d]).join(', ')})` : base;
    }
    if (unit === 'months') {
      const base = interval === 1 ? 'Todo mês' : `A cada ${interval} meses`;
      return cfg.dayOfMonth && cfg.dayOfMonth >= 1 && cfg.dayOfMonth <= 31
        ? `${base} (dia ${cfg.dayOfMonth})`
        : base;
    }
    if (unit === 'years') {
      return interval === 1 ? 'Todo ano' : `A cada ${interval} anos`;
    }
    return interval === 1 ? 'Todos os dias' : `A cada ${interval} dias`;
  }
  return 'Não repetir';
}

function computeNextWeeklyWithInterval(
  currentDate: string,
  intervalWeeks: number,
  weekdays?: number[]
): string {
  const safeInterval = Math.max(1, Math.trunc(intervalWeeks || 1));
  const validDays = [...new Set(weekdays || [])]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort((a, b) => a - b);

  if (validDays.length === 0) {
    return addDays(currentDate, safeInterval * 7);
  }

  const baseDow = parseLocalDate(currentDate).getDay();

  // 1. Verifica se ainda existe um dia marcado mais adiante nesta mesma semana (Dom=0..Sáb=6)
  const laterThisWeek = validDays.find((d) => d > baseDow);
  if (laterThisWeek !== undefined) {
    return addDays(currentDate, laterThisWeek - baseDow);
  }

  // 2. Caso contrário, pula `safeInterval` semanas a partir do domingo da semana atual
  // e cai no primeiro dia da semana selecionado (ex.: Sáb 19/12 + 2 semanas -> Sáb 02/01)
  const daysBackToSunday = -baseDow;
  const firstSelectedDow = validDays[0];
  return addDays(currentDate, daysBackToSunday + safeInterval * 7 + firstSelectedDow);
}

export function computeNextRecurrenceDate(
  currentDate: string,
  recurrence: RecurrenceRule,
  config?: RecurrenceConfig
): string | null {
  if (!isValidDateStr(currentDate)) return null;
  const cfg = normalizeRecurrenceConfig(recurrence, config);

  if (cfg.frequency === 'none') return null;
  if (cfg.frequency === 'daily') return addDays(currentDate, Math.max(1, Math.trunc(cfg.interval || 1)));
  if (cfg.frequency === 'monthly') {
    const stepMonths = Math.max(1, Math.trunc(cfg.interval || 1));
    if (cfg.dayOfMonth && cfg.dayOfMonth >= 1 && cfg.dayOfMonth <= 31) {
      const dt = parseLocalDate(currentDate);
      dt.setDate(1);
      dt.setMonth(dt.getMonth() + stepMonths);
      const lastDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
      dt.setDate(Math.min(cfg.dayOfMonth, lastDay));
      return formatLocalDate(dt);
    }
    return addMonthsLocal(currentDate, stepMonths);
  }
  if (cfg.frequency === 'yearly') {
    return addYearsLocal(currentDate, Math.max(1, Math.trunc(cfg.interval || 1)));
  }

  if (cfg.frequency === 'biweekly') {
    return computeNextWeeklyWithInterval(currentDate, 2, cfg.weekdays);
  }

  if (cfg.frequency === 'weekly') {
    return computeNextWeeklyWithInterval(currentDate, Math.max(1, Math.trunc(cfg.interval || 1)), cfg.weekdays);
  }

  if (cfg.frequency === 'custom') {
    const interval = Math.max(1, Math.trunc(cfg.interval || 1));
    const unit = cfg.unit || 'days';
    if (unit === 'weeks') {
      return computeNextWeeklyWithInterval(currentDate, interval, cfg.weekdays);
    }
    if (unit === 'months') {
      if (cfg.dayOfMonth && cfg.dayOfMonth >= 1 && cfg.dayOfMonth <= 31) {
        const dt = parseLocalDate(currentDate);
        dt.setDate(1);
        dt.setMonth(dt.getMonth() + interval);
        const lastDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
        dt.setDate(Math.min(cfg.dayOfMonth, lastDay));
        return formatLocalDate(dt);
      }
      return addMonthsLocal(currentDate, interval);
    }
    if (unit === 'years') {
      return addYearsLocal(currentDate, interval);
    }
    return addDays(currentDate, interval);
  }

  return null;
}


const WEEKDAY_NAMES_PT: Record<number, string> = {
  0: 'Domingo',
  1: 'Segunda',
  2: 'Terça',
  3: 'Quarta',
  4: 'Quinta',
  5: 'Sexta',
  6: 'Sábado',
};

/**
 * Formata dias da semana recorrentes (0=Dom..6=Sáb) em rótulo legível, ex.: "Toda Quarta e Domingo".
 */
export function formatWeeklyRecurrenceLabel(days?: number[]): string {
  if (!Array.isArray(days) || days.length === 0) return '';
  const unique = Array.from(
    new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  );
  if (unique.length === 0) return '';
  if (unique.length === 7) return 'Todos os dias';
  // Ordena segunda..sábado..domingo para leitura natural (ou ordem crescente)
  const sorted = [...unique].sort((a, b) => (a === 0 ? 7 : a) - (b === 0 ? 7 : b));
  const names = sorted.map((d) => WEEKDAY_NAMES_PT[d]);
  if (names.length === 1) {
    const d = sorted[0];
    return d === 0 || d === 6 ? `Todo ${names[0]}` : `Toda ${names[0]}`;
  }
  const last = names.pop();
  const prefix = sorted[0] === 0 || sorted[0] === 6 ? 'Todo' : 'Toda';
  return `${prefix} ${names.join(', ')} e ${last}`;
}

/**
 * Calcula a próxima data YYYY-MM-DD correspondente a um dos dias da semana (0=Dom..6=Sáb).
 * Se `strictlyAfter` for true, começa a buscar a partir do dia seguinte.
 */
export function getNextWeeklyOccurrenceDate(
  days: number[],
  fromDateStr?: string,
  strictlyAfter = false
): string {
  const valid = new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  if (valid.size === 0) return fromDateStr || getTodayStr();

  const base = fromDateStr && isValidDateStr(fromDateStr)
    ? new Date(`${fromDateStr}T12:00:00`)
    : new Date();
  if (strictlyAfter) {
    base.setDate(base.getDate() + 1);
  }

  for (let i = 0; i < 8; i += 1) {
    const candidate = new Date(base);
    candidate.setDate(base.getDate() + i);
    if (valid.has(candidate.getDay())) {
      const y = candidate.getFullYear();
      const m = String(candidate.getMonth() + 1).padStart(2, '0');
      const d = String(candidate.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  return getTodayStr();
}

/**
 * Calcula a próxima data YYYY-MM-DD para um dia do mês (1..31) >= fromDateStr.
 * Ex.: se hoje é 2026-12-08 e dayOfMonth = 1 -> 2027-01-01; se dayOfMonth = 15 -> 2026-12-15.
 */
export function getNextMonthlyOccurrenceDate(dayOfMonth: number, fromDateStr?: string): string {
  const safeDay = Math.max(1, Math.min(31, Math.trunc(dayOfMonth)));
  const baseStr = fromDateStr && isValidDateStr(fromDateStr) ? fromDateStr : getTodayStr();
  const base = parseLocalDate(baseStr);
  const year = base.getFullYear();
  const month = base.getMonth();

  const lastDayCurrent = new Date(year, month + 1, 0).getDate();
  const candidateCurrent = formatLocalDate(new Date(year, month, Math.min(safeDay, lastDayCurrent)));
  if (candidateCurrent >= baseStr) {
    return candidateCurrent;
  }

  const nextMonthFirst = new Date(year, month + 1, 1);
  const lastDayNext = new Date(nextMonthFirst.getFullYear(), nextMonthFirst.getMonth() + 1, 0).getDate();
  return formatLocalDate(
    new Date(nextMonthFirst.getFullYear(), nextMonthFirst.getMonth(), Math.min(safeDay, lastDayNext))
  );
}

/**
 * Converte YYYY-MM-DD para DD/MM/YYYY.
 */
export function formatBrDate(dateStr: string): string {
  if (!isValidDateStr(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}
