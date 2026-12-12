import { fold, normalizePtBr, normalizeCommand, parseMoneyPtBr } from './textNormalizer';
import { parseWhen } from './dateTimeParser';
import { addDays, formatLocalDate, isValidDateStr } from '../../utils/dates';
import type { Outcome } from './engineTypes';

export type Module = 'expense' | 'receivable' | 'subject' | 'academic' | 'event' | 'reminder' | 'list' | 'trip';
export interface Reference { module: Module; id: string; label: string; parent?: string; day?: string; month?: string; detail: string }
export interface NaturalContext {
  module?: Module; selected?: Reference; results: Reference[]; cursor: number;
  month: string; endMonth?: string; listId?: string; person?: string; expires: number;
  displayedMonth?: string;
  pending?: { summary: string; execute: () => Promise<Outcome> };
  resume?: (raw: string) => Promise<Outcome>;
  revise?: (raw: string) => Promise<Outcome>;
  draft?: { module: Module; raw: string; id?: string; missing?: string };
  pix: { ids: string[]; delta: number; month: string };
}
export const context: NaturalContext = { results: [], cursor: 0, month: '', expires: 0, pix: { ids: [], delta: 0, month: '' } };
export const money = (raw: string) => parseMoneyPtBr(normalizePtBr(raw));
export const num = (raw: string) => Number(normalizePtBr(raw).replace(/[^\d.]/g, ''));
export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const fail = (reply: string): Outcome => ({ reply, isError: true });
export const ask = (reply: string, resume: (raw: string) => Promise<Outcome>): Outcome => { context.resume = resume; return { reply }; };
export function field(raw: string, labels: string): string | undefined {
  const boundary='(?=,|;|$|\\s+(?:professor|turma|semestre|categoria|prioridade|observacao|descricao|prazo final|endereco|responsavel|valor total|parcela inicial)\\s)';
  const m = [...fold(raw).matchAll(new RegExp('(?:^|[,;]|\\b)(?:' + labels + ')\\s*(?:e |eh |: |:|=|para |pra )?(.+?)'+boundary, 'g'))].at(-1);
  if (!m || m.index === undefined) return undefined;
  const offset = m.index + m[0].length - m[1].length;
  return raw.slice(offset, offset + m[1].length).trim().replace(/^[: ]+/, '');
}
export function title(raw: string, nouns: string): string {
  let s = raw.replace(/^[^\p{L}]*/u, '').replace(/^(?:por favor[, ]*)?(?:cadastre|cadastra|cadastrar|registre|registrar|crie|cria|criar|adicione|adiciona|adicionar|inclua|anote|marca|marque|agende|comprei|lance|lanca|coloque|me lembre de|me lembra de|lembre-me de)\s+/i, '');
  const m = fold(s).match(new RegExp('^(?:(?:um|uma|o|a) )?(?:' + nouns + ')\\s*(?:chamad[oa] |de nome |com titulo |: )?'));
  if (m) s = s.slice(m[0].length);
  const cut = fold(s).search(/[,;]|\s+(?:(?:de|por)\s+(?:r\$\s*)?\d|(?:amanha|hoje|depois de amanha|sexta|segunda|terca|quarta|quinta|sabado|domingo)\b|para (?:dia|hoje|amanha)|(?:professor|turma|semestre|categoria|prioridade|descricao|observacao|prazo|entrega dia|as \d|dia \d|em \d+ vezes|na lista|no cartao)\b)/);
  return (cut >= 0 ? s.slice(0, cut) : s).replace(/\s+(?:de|para|pra|por)$/, '').trim();
}
const months = 'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
export function period(raw: string, now: Date): { start: string; end: string; explicit: boolean } {
  const n = fold(raw); const named = [...n.matchAll(new RegExp('\\b(' + months.join('|') + ')(?: (?:de )?(20\\d{2}))?\\b', 'g'))];
  const key = (m: RegExpMatchArray) => `${m[2] || now.getFullYear() + (/ano passado/.test(n)?-1:/deste ano|este ano/.test(n)?0:months.indexOf(m[1])<now.getMonth()?1:0)}-${String(months.indexOf(m[1]) + 1).padStart(2, '0')}`;
  if (named.length) {const correction=/quis dizer|comecando|mes inicial/.test(n);return { start: key(correction?named[named.length-1]:named[0]), end: key(named[named.length - 1]), explicit: true };}
  const iso = n.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  if (iso) return { start: iso[0], end: iso[0], explicit: true };
  const parsed = parseWhen(raw, now);
  if (parsed.date && /mes|semana|hoje|amanha|dia/.test(n)) return { start: parsed.date.slice(0, 7), end: (parsed.end || parsed.date).slice(0, 7), explicit: true };
  const month = context.month || context.displayedMonth || formatLocalDate(now).slice(0, 7);
  return { start: month, end: month, explicit: false };
}
export function dateValue(raw: string, now: Date): string {
  const iso = raw.match(/\b20\d{2}-\d{2}-\d{2}\b/);
  if (iso) return isValidDateStr(iso[0]) ? iso[0] : '';
  const e = parseWhen(raw, now); return e.invalid ? '' : e.date;
}
export function ordinal(raw: string): number {
  const n = fold(raw).replace(/^(?:o|a|numero|item) /, '').trim();
  const words = ['primeiro', 'segundo', 'terceiro', 'quarto', 'quinto', 'sexto', 'setimo', 'oitavo', 'nono', 'decimo'];
  const index = words.findIndex(w => n === w || n === w.replace(/o$/, 'a'));
  return index >= 0 ? index + 1 : /^\d+$/.test(normalizeCommand(n)) ? Number(normalizeCommand(n)) : 0;
}
export function present(refs: Reference[], heading: string, append = false): Outcome {
  if (!append) { context.results = refs; context.cursor = 0; }
  const start = context.cursor; const page = context.results.slice(start, start + 6); context.cursor += page.length;
  if (!page.length) return { reply: append ? 'Não há mais resultados.' : heading + ': não encontrei registros.' };
  if (context.results.length === 1) { context.selected = context.results[0];context.module=context.selected.module; }
  return { reply: heading + '. ' + page.map((r, i) => `${start + i + 1}. ${r.detail}`).join('. ') + (context.cursor < context.results.length ? '. Diga “os restantes” para continuar.' : '.') };
}
export function resolve(refs: Reference[], raw: string, proceed: (ref: Reference) => Promise<Outcome>): Promise<Outcome> {
  const n = fold(raw); const selected = context.selected;
  const position = ordinal(n);
  if (position && context.results[position - 1] && refs.some(r=>r.id===context.results[position-1].id)) return proceed(context.results[position - 1]);
  const exact = refs.filter(r => n.includes(fold(r.label)));
  if (exact.length === 1) return proceed(exact[0]);
  const loose = exact.length ? exact : refs.filter(r => fold(r.label).split(' ').some(w => w.length > 3 && new RegExp('\\b' + w + '\\b').test(n)));
  if (loose.length === 1) return proceed(loose[0]);
  if (/\b(?:esse|essa|isso|ele|ela|dele|dela|nele|nela|este|esta)\b/.test(n) && selected && refs.some(r => r.id === selected.id)) return proceed(selected);
  if(!loose.length&&selected&&refs.some(r=>r.id===selected.id)&&/^(?:mude|muda|altere|edite|troque|acrescente|o semestre|a turma|o professor|prioridade|observacao|descricao|reserve)/.test(n))return proceed(selected);
  const candidates = loose.length ? loose : refs;
  if (candidates.length === 1) return proceed(candidates[0]);
  const listing = present(candidates, 'Qual item? Diga o número ou nome');
  return Promise.resolve(ask(listing.reply, answer => {
    const index = ordinal(answer);
    const found = index ? context.results[index - 1] : candidates.find(r => fold(r.label) === fold(answer));
    if (!found) return Promise.resolve(ask('Não identifiquei. Diga o número da lista.', next => resolve(candidates, next, proceed)));
    return proceed(found);
  }));
}
export function confirm(summary: string, execute: () => Promise<Outcome>): Outcome {
  context.pending = { summary, execute }; return { reply: summary + '. Confirma?' };
}
export function dateRange(raw: string, now: Date): { start: string; end: string } {
  const range=fold(raw).match(/(?:entre|de)\s+((?:hoje|amanha|dia |\d{1,2}\/|20\d{2}-).+?)\s+(?:ate|a|e)\s+(.+)$/);
  if(range){const start=dateValue(range[1],now);const end=dateValue(range[2],now)||dateValue('dia '+range[2],now);if(start&&end)return {start,end};}
  const parsed = parseWhen(raw, now); const date = dateValue(raw, now);
  return { start: date, end: parsed.end || date };
}
export function tomorrow(date: string) { return addDays(date, 1); }
