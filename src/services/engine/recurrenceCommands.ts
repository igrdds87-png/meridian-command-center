import type { RecurrenceConfig, RecurrenceRule } from '../../database/types';
import { addDays, formatLocalDate, parseLocalDate } from '../../utils/dates';
import { normalizeCommand as normalizePtBr } from './textNormalizer';
import { dateValue, field } from './naturalShared';

export function recurrenceFields(raw: string, now: Date, date: string): { recurrence: RecurrenceRule; recurrenceConfig: RecurrenceConfig } | undefined {
  const n = normalizePtBr(raw);
  const weekdays = 'domingo segunda terca quarta quinta sexta sabado'.split(' ').flatMap((day, index) => n.includes(day) ? [index] : []);
  if (!/diari|todo dia|todos os dias|semana|mensal|todo mes|anual|todo ano|quinzenal|a cada|sem repet|sem recorr|toda (?:segunda|terca|quarta|quinta|sexta)|todo (?:sabado|domingo)/.test(n) && weekdays.length<2) return;
  let frequency: RecurrenceConfig['frequency'] = 'none'; let interval = 1; let unit: RecurrenceConfig['unit'];
  const custom = n.match(/a cada (\d+) (dias?|semanas?|mes(?:es)?|anos?)/);
  if (custom) { frequency = 'custom'; interval = +custom[1]; unit = custom[2].startsWith('dia') ? 'days' : custom[2].startsWith('semana') ? 'weeks' : custom[2].startsWith('mes') ? 'months' : 'years'; }
  else if (/semana sim.*semana nao|quinzenal/.test(n)) frequency = 'biweekly';
  else if (/seman|toda (?:segunda|terca|quarta|quinta|sexta)|todo (?:sabado|domingo)/.test(n) || weekdays.length) frequency = 'weekly';
  else if (/mensal|todo mes/.test(n)) frequency = 'monthly';
  else if (/anual|todo ano/.test(n)) frequency = 'yearly';
  else if (/diari|todo dia|todos os dias/.test(n)) frequency = 'daily';
  if (/sem repet|sem recorr/.test(n)) frequency = 'none';
  const label: Record<RecurrenceConfig['frequency'], RecurrenceRule> = { none: 'Nenhuma', daily: 'Diária', weekly: 'Semanal', biweekly: 'Quinzenal', monthly: 'Mensal', yearly: 'Anual', custom: 'Personalizada' };
  const start = field(raw, 'inicio|a partir de'); const end = field(raw, 'termina em|termino|ate');
  if(interval<1 || interval>10000)throw new Error('Intervalo de recorrência deve estar entre 1 e 10000.');
  if(start&&!dateValue(start,now))throw new Error('Data de início da repetição inválida.');
  if(end&&!dateValue(end,now))throw new Error('Data de término da repetição inválida.');
  const exceptions = field(raw, 'exceto|excecoes');
  return { recurrence: label[frequency], recurrenceConfig: { frequency, interval, unit, weekdays: weekdays.length ? weekdays : undefined, dayOfMonth: date ? +date.slice(-2) : undefined, anchor: /apos concluir|depois de concluir/.test(n) ? 'completion' : 'calendar', startDate: start ? dateValue(start, now) : date || undefined, endDate: end ? dateValue(end, now) : undefined, exceptions: exceptions ? exceptions.split(/ e |\//).map(s => dateValue(s, now)).filter(Boolean) : undefined } };
}
export function recurrenceSummary(config?: RecurrenceConfig): string {
  if (!config || config.frequency === 'none') return '';
  const names={none:'sem repetição',daily:'diária',weekly:'semanal',biweekly:'semana sim, semana não',monthly:'mensal',yearly:'anual',custom:'personalizada'};
  const units={days:'dias',weeks:'semanas',months:'meses',years:'anos'};
  return ` Repetição ${names[config.frequency]}, intervalo ${config.interval || 1} ${config.unit?units[config.unit]:''}${config.weekdays?.length ? ', dias ' + config.weekdays.map(d => ['domingo','segunda','terça','quarta','quinta','sexta','sábado'][d]).join(', ') : ''}. Base ${config.anchor === 'completion' ? 'na conclusão' : 'na data agendada'}${config.endDate ? ', até ' + config.endDate : ''}${config.exceptions?.length ? ', exceto ' + config.exceptions.join(', ') : ''}.${config.dayOfMonth && config.dayOfMonth > 28 ? ' Meses curtos usam o último dia e depois retornam ao dia ' + config.dayOfMonth + '.' : ''}`;
}
export function nextWeekday(date: string, weekday: number): string {
  const dt = parseLocalDate(date || formatLocalDate(new Date()));
  return addDays(formatLocalDate(dt), (weekday - dt.getDay() + 7) % 7);
}
