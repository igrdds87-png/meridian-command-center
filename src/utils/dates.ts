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
    case 'Mensal':
      return { frequency: 'monthly' };
    case 'Anual':
      return { frequency: 'yearly' };
    case 'Personalizada':
      return { frequency: 'custom', interval: 2, unit: 'days' };
    default:
      return { frequency: 'none' };
  }
}

export function formatRecurrenceSummary(rule: RecurrenceRule, config?: RecurrenceConfig): string {
  const cfg = normalizeRecurrenceConfig(rule, config);
  if (cfg.frequency === 'none') return 'Não repetir';
  if (cfg.frequency === 'daily') return 'Diariamente';
  if (cfg.frequency === 'monthly') return 'Mensalmente';
  if (cfg.frequency === 'yearly') return 'Anualmente';
  if (cfg.frequency === 'weekly') {
    const days = [...new Set(cfg.weekdays || [])].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
    if (days.length === 0) return 'Semanalmente';
    if (days.length === 5 && days.join(',') === '1,2,3,4,5') return 'Dias úteis';
    return `Semanal (${days.map((d) => WEEKDAYS_SHORT[d]).join(', ')})`;
  }
  if (cfg.frequency === 'custom') {
    const interval = Math.max(1, cfg.interval || 1);
    const unit = cfg.unit === 'weeks' ? (interval === 1 ? 'semana' : 'semanas') : interval === 1 ? 'dia' : 'dias';
    return `A cada ${interval} ${unit}`;
  }
  return 'Não repetir';
}

export function computeNextRecurrenceDate(
  currentDate: string,
  recurrence: RecurrenceRule,
  config?: RecurrenceConfig
): string | null {
  if (!isValidDateStr(currentDate)) return null;
  const cfg = normalizeRecurrenceConfig(recurrence, config);

  if (cfg.frequency === 'none') return null;
  if (cfg.frequency === 'daily') return addDays(currentDate, 1);
  if (cfg.frequency === 'monthly') return addMonthsLocal(currentDate, 1);
  if (cfg.frequency === 'yearly') return addYearsLocal(currentDate, 1);

  if (cfg.frequency === 'weekly') {
    const validDays = [...new Set(cfg.weekdays || [])]
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      .sort((a, b) => a - b);

    if (validDays.length === 0) {
      return addDays(currentDate, 7);
    }

    const baseDow = parseLocalDate(currentDate).getDay();
    for (let offset = 1; offset <= 7; offset += 1) {
      const candidateDow = (baseDow + offset) % 7;
      if (validDays.includes(candidateDow)) {
        return addDays(currentDate, offset);
      }
    }
    return addDays(currentDate, 7);
  }

  if (cfg.frequency === 'custom') {
    const interval = Math.max(1, Math.trunc(cfg.interval || 1));
    const stepDays = cfg.unit === 'weeks' ? interval * 7 : interval;
    return addDays(currentDate, stepDays);
  }

  return null;
}
