import { parseLocalDate } from '../../utils/dates';
export const persona = { address: 'Senhor Igor' };
export const missing = 'Não encontrei essa informação nos seus registros.';
export const displayDate = (d: string) =>
  d
    ? parseLocalDate(d).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
    : 'sem data';
export const when = (date: string, time: string) =>
  displayDate(date) + (time ? ' às ' + time : ', sem horário definido');
export function sayTime(now: Date) {
  const h = now.getHours(),
    m = now.getMinutes();
  return (
    (h === 1 ? 'É uma hora' : 'São ' + h + ' horas') +
    (m ? ' e ' + m + (m === 1 ? ' minuto' : ' minutos') : '') +
    ', ' +
    persona.address +
    '.'
  );
}
export const speech = (s: string) =>
  s
    .replace(/[#*_~\x60]|\p{Extended_Pictographic}/gu, '')
    .replace(
      /\b(\d\d):(\d\d)\b/g,
      (_, h, m) => Number(h) + ' horas' + (+m ? ' e ' + Number(m) + ' minutos' : ''),
    );
