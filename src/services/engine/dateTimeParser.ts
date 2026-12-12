import { addDays, formatLocalDate, formatLocalTime, pad2, parseLocalDate } from '../../utils/dates';
import { fold, parseSpokenNumberChunk } from './textNormalizer';

const weekdays = 'domingo segunda terca quarta quinta sexta sabado'.split(' ');
const months =
  'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
const number =
  '(?:\\d+|vinte(?: e (?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove))?|trinta|quarenta|cinquenta|sessenta|uma?|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove)';
const value = (s: string) => parseSpokenNumberChunk(s.split(' ')) ?? NaN;

export function daysUntil(today: string, date: string) {
  return Math.round((+parseLocalDate(date) - +parseLocalDate(today)) / 86400000);
}

export function parseWhen(raw: string, now: Date) {
  let rest = fold(raw);
  const today = formatLocalDate(now);
  let date = '',
    time = '',
    end = '',
    period = '',
    invalid = false,
    ambiguous = false;
  function take(re: RegExp) {
    const m = rest.match(re);
    if (m) rest = rest.replace(re, ' '.repeat(m[0].length));
    return m;
  }
  const delta = take(new RegExp('\\bdaqui (?:a |ha )?(' + number + ') (minutos?|horas?|dias?)\\b'));
  const relative = take(/\b(depois de amanha|amanha|ontem|hoje)\b/);
  const week = take(
    /(?<!dia da )\b(proxima semana|semana que vem|esta semana|essa semana|minha semana|semana)\b/,
  );
  const weekday = take(
    /\b(?:proxim[ao] )?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[- ]feira)?\b/,
  );
  const month = take(/\b(?:proximo mes|mes que vem|este mes|nesse mes)\b/);
  const calendar = take(
    new RegExp(
      '\\b(?:dia )?(' + number + ')(?: de (' +
        months.join('|') +
        ')(?: de (\\d{4}))?|/(\\d{1,2})(?:/(\\d{4}))?)\\b',
    ),
  );
  const day = take(new RegExp('\\bdia (' + number + ')\\b'));
  const natal = take(/\bnatal\b/);
  if ([delta, relative, weekday, calendar, day, natal].filter(Boolean).length > 1) invalid = true;
  if (delta) {
    const count = value(delta[1]);
    if (delta[2].startsWith('dia')) date = addDays(today, count);
    else {
      const target = new Date(+now + count * (delta[2].startsWith('hora') ? 3600000 : 60000));
      date = formatLocalDate(target);
      time = formatLocalTime(target);
    }
  } else if (relative)
    date = addDays(
      today,
      relative[1] === 'hoje' ? 0 : relative[1] === 'ontem' ? -1 : relative[1] === 'amanha' ? 1 : 2,
    );
  else if (weekday) {
    const diff = weekdays.indexOf(weekday[1]) - now.getDay();
    date = addDays(
      today,
      week
        ? diff + (/proxima|vem/.test(week[0]) ? 7 : 0)
        : (diff + 7) % 7 || (weekday[0].startsWith('proxim') ? 7 : 0),
    );
  } else if (calendar || day || natal) {
    const d = calendar ? value(calendar[1]) : day ? value(day[1]) : 25;
    const mo = calendar
      ? calendar[4]
        ? +calendar[4] - 1
        : months.indexOf(calendar[2])
      : natal
        ? 11
        : now.getMonth();
    const year = calendar?.[3] || calendar?.[5];
    const dt = new Date(Number(year) || now.getFullYear(), mo, d);
    if (!year && formatLocalDate(dt) < today) {
      if (day) dt.setMonth(mo + 1, d);
      else dt.setFullYear(dt.getFullYear() + 1, mo, d);
    }
    invalid = invalid || mo < 0 || mo > 11 || dt.getDate() !== d;
    date = formatLocalDate(dt);
  } else if (week) {
    date = addDays(today, (/proxima|vem/.test(week[0]) ? 7 : 0) - now.getDay());
    end = addDays(date, 6);
  } else if (month) {
    const m = now.getMonth() + (/proximo|vem/.test(month[0]) ? 1 : 0);
    date = formatLocalDate(new Date(now.getFullYear(), m, 1));
    end = formatLocalDate(new Date(now.getFullYear(), m + 1, 0));
  }
  const part = take(/(?<!meia[- ])\b(?:de |da |a |pela |na )?(manha|tarde|noite)\b/);
  period = part?.[1] || '';
  const special = take(/\b(?:as? )?(meio[- ]dia|meia[- ]noite)\b/);
  const before = take(new RegExp('\\bquinze para (?:as? )?(' + number + ')\\b'));
  const clock =
    take(/\b(?:as? )?(\d{1,2})(?:h|:)(\d{1,2})?\b/) ||
    take(
      new RegExp(
        '\\b(?:as? |^|(?=' +
          number +
          ' (?:e meia|horas?)))(' +
          number +
          ')(?: horas?)?(?: e (meia|' +
          number +
          '))?\\b',
      ),
    );
  if (special || before || clock) {
    if (time) invalid = true;
    let h = special ? (special[1].startsWith('meio') ? 12 : 0) : value((before || clock)![1]);
    const min = before ? 45 : clock?.[2] ? (clock[2] === 'meia' ? 30 : value(clock[2])) : 0;
    if (period === 'manha' && h === 12) h = 0;
    if ((period === 'tarde' || period === 'noite') && h < 12) h += 12;
    if (before) h = (h + 23) % 24;
    if (h > 23 || min > 59 || !Number.isFinite(h + min)) invalid = true;
    else time = pad2(h) + ':' + pad2(min);
    ambiguous =
      !period && !special && h > 0 && h < 12 && !/[:h]/.test(clock?.[0] || '') && !before && !clock?.[2];
  }
  if (/\b(?:\d{1,2}(?:h|:)\d{1,2}|as \d+|daqui a|dia \d+)\b/.test(rest)) invalid = true;
  const remainder = raw
    .split('')
    .map((c, i) => (rest[i] === ' ' ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return { date, time, end, period, invalid, ambiguous, remainder };
}
