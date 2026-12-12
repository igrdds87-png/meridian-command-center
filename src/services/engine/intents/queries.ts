import type { MeridianSnapshot } from '../../../database/repositories';
import {
  addMonths,
  calculateMonthSummary,
  formatCurrency,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../../../modules/finance/financeEngine';
import { formatLocalTime, formatLocalDate, parseLocalDate, pad2 } from '../../../utils/dates';
import type { Entities } from '../engineTypes';
import type { Intent } from '../intentClassifier';
import { daysUntil } from '../dateTimeParser';
import { displayDate, missing, sayTime, when } from '../responseGenerator';
import { fold } from '../textNormalizer';

type Item = { id?: string; date: string; time: string; title: string; kind: string; endTime?: string };
function tripAnswer(s: MeridianSnapshot, n: string, today: string, time: string) {
  const trips = s.trips.map((t) => ({
    ...t,
    days: [...t.days].sort((a, b) => a.dayNumber - b.dayNumber),
  }));
  const trip =
    trips.find((t) => n.includes(fold(t.title))) ??
    trips
      .filter((t) => t.days.some((d) => d.date >= today))
      .sort((a, b) => a.days[0].date.localeCompare(b.days[0].date))[0] ??
    trips[0];
  if (!trip?.days.length || trip.days.some((d) => d.date && !/^\d{4}-\d{2}-\d{2}$/.test(d.date)))
    return missing;
  if (n.includes('falt')) {
    const start = trip.days[0].date;
    if (!start) return missing;
    const count = daysUntil(today, start);
    return count < 0
      ? 'A data de início já passou.'
      : count === 0
        ? 'A viagem começa hoje.'
        : count === 1
          ? 'Falta um dia para a viagem.'
          : 'Faltam ' + count + ' dias para a viagem.';
  }
  const day = ['primeiro', 'segundo', 'terceiro'].findIndex((x) => n.includes(x)) + 1;
  const list = trip.days.filter((d) => !day || d.dayNumber === day);
  if (/proxim/.test(n)) {
    for (const d of list.filter((d) => d.date >= today)) {
      const activity = [...d.activities]
        .sort((a, b) => a.order - b.order)
        .find((a) => {
          if (a.completed) return false;
          if (d.date > today) return true;
          const m = a.timeRange.match(/\b(\d{1,2})[:h](\d{2})?/);
          return m && pad2(+m[1]) + ':' + (m[2] || '00') >= time;
        });
      if (activity) return activity.title + ', ' + displayDate(d.date) + ' ' + activity.timeRange + '.';
    }
    return missing;
  }
  return (
    list
      .map(
        (d) =>
          displayDate(d.date) +
          ', ' +
          (day
            ? [...d.activities]
                .sort((a, b) => a.order - b.order)
                .map((a) => a.timeRange + ' ' + a.title)
                .join(', ') ||
              d.subtitle ||
              d.title
            : d.subtitle || d.title),
      )
      .join('. ') || missing
  );
}
export function clockAnswer(id: Intent, e: Entities, now: Date) {
  const today = formatLocalDate(now);
  switch (id) {
    case 'GET_TIME':
      return sayTime(now);
    case 'GET_WEEKDAY':
      return parseLocalDate(e.date || today).toLocaleDateString('pt-BR', { weekday: 'long' }) + '.';
    case 'GET_DATE':
    case 'GET_TOMORROW_DATE':
      return displayDate(e.date || today) + '.';
    case 'GET_DAYS_UNTIL': {
      if (!e.date) return missing;
      const count = daysUntil(today, e.date);
      return count < 0
        ? 'Essa data já passou.'
        : count === 0
          ? 'É hoje.'
          : count === 1
            ? 'Falta um dia.'
            : 'Faltam ' + count + ' dias.';
    }
  }
}

export function query(id: Intent, n: string, e: Entities, s: MeridianSnapshot, now: Date): string {
  const today = formatLocalDate(now),
    time = formatLocalTime(now);
  if (id === 'GET_TRIP' || id === 'GET_DAYS_UNTIL') return tripAnswer(s, n, today, time);
  const f = s.finance;
  const month = (e.date || today).slice(0, 7);
  const bills = (key: string) => getExpensesForMonth(f.expenses, key, f.statuses);
  if (id === 'CONSULTAR_FINANCAS') {
    const due = (f.receivables || []).filter((r) => r.status === 'pendente' && r.valorRestante > 0);
    const total = due.reduce((a, r) => a + r.valorRestante, 0);
    const balance = f.saldoEmConta ?? 0;
    const summary = calculateMonthSummary(bills(month), getIncomeForMonth(f.incomeConfig, month));
    if (/me deve/.test(n) && !n.includes('quem')) {
      const found = due.filter((r) => (' ' + n + ' ').includes(' ' + fold(r.nome) + ' '));
      return found.length === 1
        ? found[0].nome + ' deve ' + formatCurrency(found[0].valorRestante) + '.'
        : missing;
    }
    if (/quem/.test(n))
      return (
        due.map((r) => r.nome + ', ' + formatCurrency(r.valorRestante)).join('. ') ||
        'Não há valores pendentes a receber.'
      );
    if (/falta pagar/.test(n))
      return 'Faltam pagar ' + formatCurrency(summary.totalIgorPendente) + ' em Minhas Contas.';
    if (/gastei|paguei|despesas/.test(n))
      return (
        'Pagamentos em Minhas Contas, ' +
        formatCurrency(summary.totalIgorPago) +
        '. No cartão, ' +
        formatCurrency(summary.totalCartaoPago) +
        '.'
      );
    if (/a receber/.test(n)) return 'Há ' + formatCurrency(total) + ' a receber.';
    if (!/\b(?:contas|vencimentos?|conta venc)/.test(n))
      return (
        'Saldo em conta de ' +
        formatCurrency(balance) +
        ', com ' +
        formatCurrency(total) +
        ' a receber. Total projetado de ' +
        formatCurrency(balance + total) +
        '.'
      );
  }
  const items: Item[] = [];
  for (const r of s.reminders) if (!r.completed && !r.deletedAt) items.push({ ...r, kind: 'reminder' });
  for (const a of s.academicActivities)
    if (!['Cancelado', 'Entregue', 'Concluído'].includes(a.status))
      items.push({ ...a, date: a.date || a.dueDate, kind: a.type });
  for (const c of s.calendarEvents)
    items.push({ ...c, kind: 'event', time: c.allDay ? '' : c.startTime });
  const periods = new Set([month, (e.end || e.date || today).slice(0, 7)]);
  if (
    !e.date &&
    [
      'GET_NEXT_EVENT',
      'GET_NEXT_TASK',
      'CONSULTAR_FINANCAS',
      'GET_PENDING_TASKS',
      'GET_OVERDUE_TASKS',
    ].includes(id)
  ) {
    const direction = id === 'GET_OVERDUE_TASKS' || /atrasad|vencid/.test(n) ? -1 : 1;
    for (let i = 1; i <= 12; i++) periods.add(addMonths(month, i * direction));
  }
  for (const key of periods) {
    const [y, m] = key.split('-').map(Number);
    for (const b of bills(key))
      if (!b.pago && b.diaVencimento)
        items.push({
          title: b.nome,
          kind: 'bill',
          time: '',
          date: key + '-' + pad2(Math.min(b.diaVencimento, new Date(y, m, 0).getDate())),
        });
  }
  const past = (a: Item) =>
    a.date && (a.date < today || (a.date === today && !!a.time && (a.endTime || a.time) < time));
  const next =
    id.startsWith('GET_NEXT') || /proxim[oa]s? (?:prova|avaliacao|aula|atividade|conta)/.test(n);
  const allDates =
    next ||
    [
      'GET_PENDING_TASKS',
      'GET_OVERDUE_TASKS',
      'LIST_REMINDERS',
      'GET_ACADEMIC',
      'CONSULTAR_FINANCAS',
    ].includes(id);
  const start = e.date || (allDates ? '' : today);
  const filtered = items
    .filter((a) => {
      if (start && (a.date < start || a.date > (e.end || start))) return false;
      if (next && (!a.date || past(a))) return false;
      if (
        e.time &&
        !(a.time && (a.time === e.time || (a.time < e.time && a.endTime && a.endTime > e.time)))
      )
        return false;
      if (
        e.period &&
        !e.time &&
        (!a.time || (a.time < '12:00' ? 'manha' : a.time < '18:00' ? 'tarde' : 'noite') !== e.period)
      )
        return false;
      switch (id) {
        case 'LIST_REMINDERS':
          return a.kind === 'reminder' && (!/atrasad|vencid/.test(n) || past(a));
        case 'GET_NEXT_EVENT':
          return a.kind === 'event' || a.kind === 'Aula' || a.kind === 'Prova';
        case 'GET_NEXT_TASK':
          return a.kind !== 'event' && a.kind !== 'bill';
        case 'GET_OVERDUE_TASKS':
          return past(a) && a.kind !== 'event';
        case 'GET_ACADEMIC':
          if (/prova|avaliacao/.test(n)) return a.kind === 'Prova';
          if (/aula/.test(n)) return a.kind === 'Aula';
          if (/trabalho|entregar/.test(n)) return ['Trabalho', 'Entrega'].includes(a.kind);
          return !['bill', 'reminder', 'event'].includes(a.kind);
        case 'CONSULTAR_FINANCAS':
          return a.kind === 'bill' && (!/atrasad|vencid/.test(n) || past(a));
        default:
          return true;
      }
    })
    .sort(
      (a, b) =>
        (a.date || '9999').localeCompare(b.date || '9999') ||
        (a.time || '24:00').localeCompare(b.time || '24:00'),
    );
  const seen = new Set<string>();
  const unique = filtered.filter((a) => {
    const key = [a.kind, a.id || a.title, a.date, a.time].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!unique.length)
    return id === 'CHECK_AVAILABILITY'
      ? 'Não encontrei compromissos marcados nesse período.'
      : 'Não encontrei itens para essa consulta.';
  const limit = next && id !== 'CONSULTAR_FINANCAS' ? 1 : id === 'GET_WEEK_SUMMARY' ? 7 : 5;
  const text = unique
    .slice(0, limit)
    .map((a) => a.title + ', ' + when(a.date, a.time) + (past(a) ? ', já passou' : ''))
    .join('. ');
  return (
    (id === 'CHECK_AVAILABILITY' ? 'Consta na agenda. ' : '') +
    text +
    '.' +
    (limit > 1 && unique.length > limit ? ' E mais ' + (unique.length - limit) + '.' : '')
  );
}
