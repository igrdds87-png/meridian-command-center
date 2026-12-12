import type { ReminderList } from '../../database/types';
import { parseWhen } from './dateTimeParser';
import type { Entities } from './engineTypes';
import { fold } from './textNormalizer';

export function extractReminder(raw: string, now: Date, lists: ReminderList[]): Entities {
  const text = raw
    .replace(
      /^(?:(?:me )?(?:lembre|lembra|avise|avisa|recorde)(?:-me)?|(?:crie|criar|cria|fa[çc]a|novo|anote) (?:um )?lembrete|adicion[ae]|coloca|inclua|lembrete)\b[,: ]*/i,
      '',
    )
    .replace(/^(?:um lembrete |o lembrete )?(?:de |para |pra )?/i, '');
  const e: Entities = parseWhen(text.replace(/(?:sem hor[áa]rio|dia todo)$/i, ''), now);
  let title = e.remainder;
  const key = fold(title);
  const match = lists
    .filter((l) => (' ' + key + ' ').includes(' na lista ' + fold(l.name) + ' '))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (match) {
    const start = key.indexOf('na lista ');
    title = (title.slice(0, start) + ' ' + title.slice(start + 9 + match.name.length)).trim();
    e.listId = match.id;
  } else if (key.includes('na lista ')) e.listId = '';
  e.title = title
    .replace(/^(?:para|de|pra) |(?:^| )(?:para|pra|na|no|[àa]s?|de|em)$/gi, '')
    .replace(/^[, :]+|[, :]+$/g, '')
    .trim();
  return e;
}

export function targetName(raw: string) {
  return raw
    .replace(/^\S+ /, '')
    .replace(/^(?:o |a )?(?:lembrete|tarefa)(?: de| do| da)?\b */i, '')
    .replace(/^[ao] /i, '')
    .replace(/ (?:como )?conclu[ií]d[oa]$/i, '')
    .trim();
}
