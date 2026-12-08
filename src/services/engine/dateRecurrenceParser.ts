import {
  addDays,
  addMonthsLocal,
  formatLocalDate,
  getNextMonthlyOccurrenceDate,
  getNextWeeklyOccurrenceDate,
  pad2,
} from '../../utils/dates';
import { stripAccents } from './normalizer';

export type OfflineRecurrenceKind = 'nenhuma' | 'diaria' | 'semanal' | 'mensal' | 'anual';

export interface ParsedTemporal {
  dataInicio: string; // '' ou YYYY-MM-DD
  horario: string; // '' ou HH:mm
  recorrencia: OfflineRecurrenceKind;
  diaDoMes?: number;
  diasSemanaRecorrentes: number[]; // 0=Dom..6=Sáb
  diasSemanaNomes: string[]; // ex.: ['segunda', 'quinta']
  recorrenteContinuo: boolean;
  /** Texto restante após remoção das cláusulas temporais e de recorrência */
  remainderText: string;
}

const MONTH_MAP: Record<string, number> = {
  janeiro: 1,
  jan: 1,
  fevereiro: 2,
  fev: 2,
  marco: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  maio: 5,
  mai: 5,
  junho: 6,
  jun: 6,
  julho: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  setembro: 9,
  set: 9,
  outubro: 10,
  out: 10,
  novembro: 11,
  nov: 11,
  dezembro: 12,
  dez: 12,
};

const WEEKDAY_SPECS: Array<{ num: number; name: string; regex: RegExp }> = [
  { num: 0, name: 'domingo', regex: /\bdomingos?\b/i },
  { num: 1, name: 'segunda', regex: /\bsegundas?(?:[\s-]feiras?)?\b/i },
  { num: 2, name: 'terça', regex: /\bter[çc]as?(?:[\s-]feiras?)?\b/i },
  { num: 3, name: 'quarta', regex: /\bquartas?(?:[\s-]feiras?)?\b/i },
  { num: 4, name: 'quinta', regex: /\bquintas?(?:[\s-]feiras?)?\b/i },
  { num: 5, name: 'sexta', regex: /\bsextas?(?:[\s-]feiras?)?\b/i },
  { num: 6, name: 'sábado', regex: /\bs[áa]bados?\b/i },
];

function computeNextExplicitDayMonth(day: number, month: number, todayStr: string): string {
  const [y] = todayStr.split('-').map(Number);
  const safeMonth = Math.max(1, Math.min(12, month));
  const lastDayThisYear = new Date(y, safeMonth, 0).getDate();
  const candidate = `${y}-${pad2(safeMonth)}-${pad2(Math.min(day, lastDayThisYear))}`;
  if (candidate >= todayStr) return candidate;
  const nextY = y + 1;
  const lastDayNextYear = new Date(nextY, safeMonth, 0).getDate();
  return `${nextY}-${pad2(safeMonth)}-${pad2(Math.min(day, lastDayNextYear))}`;
}

export function parseTemporalAndRecurrence(
  cleanedText: string,
  now: Date = new Date()
): ParsedTemporal {
  const todayStr = formatLocalDate(now);
  let remainder = cleanedText;
  const norm = stripAccents(cleanedText);

  let dataInicio = '';
  let horario = '';
  let recorrencia: OfflineRecurrenceKind = 'nenhuma';
  let diaDoMes: number | undefined;
  let diasSemanaRecorrentes: number[] = [];
  let diasSemanaNomes: string[] = [];
  let recorrenteContinuo = false;

  // 1. Extração de horário
  if (/\b(?:ao\s+)?meio[\s-]dia\b/i.test(remainder)) {
    horario = '12:00';
    remainder = remainder.replace(/\b(?:ao\s+)?meio[\s-]dia\b/gi, ' ');
  } else if (/\b(?:[àa]\s+)?meia[\s-]noite\b/i.test(remainder)) {
    horario = '00:00';
    remainder = remainder.replace(/\b(?:[àa]\s+)?meia[\s-]noite\b/gi, ' ');
  } else {
    const timeColon = remainder.match(/(?:(?:[àa]s|as)\s+)?\b([01]?\d|2[0-3]):([0-5]\d)\s*(?:h|hrs?|horas?)?\b/i);
    if (timeColon) {
      horario = `${pad2(Number(timeColon[1]))}:${timeColon[2]}`;
      remainder = remainder.replace(timeColon[0], ' ');
    } else {
      const timeHour = remainder.match(
        /(?:(?:[àa]s|as)\s+)?\b([01]?\d|2[0-3])\s*(?:h(?:oras?)?|hrs?)(?:\s*e\s*([0-5]\d)|\s*([0-5]\d))?\b/i
      );
      if (timeHour) {
        const hh = Number(timeHour[1]);
        const mm = Number(timeHour[2] || timeHour[3] || 0);
        horario = `${pad2(hh)}:${pad2(mm)}`;
        remainder = remainder.replace(timeHour[0], ' ');
      }
    }
  }

  // 2. Detecção de recorrência mensal contínua
  const monthlyRegex =
    /\b(?:para\s+se\s+repetir\s+todos?\s+os?\s+mes(?:es)?|que\s+fique\s+sempre\s+indo\s+a\s+cada\s+m[êe]s|se\s+repet(?:ir|indo)\s+(?:todo\s+m[êe]s|todos?\s+os?\s+meses|a\s+cada\s+m[êe]s)|todos?\s+os?\s+meses|todo\s+(?:o\s+)?m[êe]s|a\s+cada\s+m[êe]s|de\s+cada\s+m[êe]s|por\s+m[êe]s|mensalmente|mensal)\b/gi;
  if (monthlyRegex.test(cleanedText)) {
    recorrencia = 'mensal';
    recorrenteContinuo = true;
    remainder = remainder.replace(monthlyRegex, ' ');
  }

  // 3. Detecção de recorrência semanal contínua
  const foundWeekdays: Array<{ num: number; name: string }> = [];
  for (const spec of WEEKDAY_SPECS) {
    if (spec.regex.test(cleanedText)) {
      foundWeekdays.push({ num: spec.num, name: spec.name });
    }
  }

  const hasWeeklyTrigger =
    /\b(?:toda\s+semana|todas?\s+as?\s+semanas|semanalmente|semanal|tod[ao]s?\s+(?:as?\s+|os?\s+)?(?:segundas?|ter[çc]as?|quartas?|quintas?|sextas?|s[áa]bados?|domingos?))\b/i.test(
      cleanedText
    );

  if (recorrencia === 'nenhuma' && (hasWeeklyTrigger || foundWeekdays.length >= 2)) {
    recorrencia = 'semanal';
    recorrenteContinuo = true;
    // Ordena mantendo ordem lógica segunda..domingo
    const ordered = foundWeekdays.sort((a, b) => (a.num === 0 ? 7 : a.num) - (b.num === 0 ? 7 : b.num));
    diasSemanaRecorrentes = ordered.map((d) => d.num);
    diasSemanaNomes = ordered.map((d) => d.name);

    // Remove cláusula semanal do remainder
    remainder = remainder
      .replace(
        /\b(?:para\s+se\s+repetir\s+)?(?:toda\s+semana|todas?\s+as?\s+semanas|semanalmente|semanal)\b/gi,
        ' '
      )
      .replace(
        /\b(?:tod[ao]s?\s+(?:os?\s+|as?\s+)?)?(?:(?:segundas?|ter[çc]as?|quartas?|quintas?|sextas?|s[áa]bados?|domingos?)(?:[\s-]feiras?)?(?:\s*(?:,|e)\s*)?)+\b/gi,
        ' '
      );
  }

  // 4. Recorrência anual
  const yearlyRegex = /\b(?:todo\s+ano|todos?\s+os?\s+anos|a\s+cada\s+ano|anualmente|anual)\b/gi;
  if (recorrencia === 'nenhuma' && yearlyRegex.test(cleanedText)) {
    recorrencia = 'anual';
    recorrenteContinuo = true;
    remainder = remainder.replace(yearlyRegex, ' ');
  }

  // 5. Recorrência diária ("todo dia" somente quando NÃO seguido de número como "todo dia 1")
  const dailyRegex = /\b(?:todos?\s+os?\s+dias|diariamente|di[áa]rio|todo\s+dia(?!\s+\d))\b/gi;
  if (recorrencia === 'nenhuma' && dailyRegex.test(cleanedText)) {
    recorrencia = 'diaria';
    recorrenteContinuo = true;
    remainder = remainder.replace(dailyRegex, ' ');
  }

  // Remove frases auxiliares de continuidade ("que fique sempre indo", "para se repetir", "sempre")
  remainder = remainder.replace(
    /\b(?:que\s+fique\s+sempre(?:\s+indo)?|para\s+se\s+repetir|pra\s+se\s+repetir|se\s+repetindo|repetindo\s+sempre)\b/gi,
    ' '
  );

  // 6. Extração de datas explícitas e relativas
  const explicitSlash = remainder.match(/\b(?:no\s+dia\s+|dia\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i);
  const explicitMonthWord = remainder.match(
    /\b(?:no\s+dia\s+|dia\s+)?(\d{1,2})\s+de\s+(janeiro|jan|fevereiro|fev|mar[çc]o|mar|abril|abr|maio|mai|junho|jun|julho|jul|agosto|ago|setembro|set|outubro|out|novembro|nov|dezembro|dez)(?:\s+de\s+(\d{4}))?\b/i
  );

  if (explicitSlash) {
    const d = Number(explicitSlash[1]);
    const m = Number(explicitSlash[2]);
    const rawY = explicitSlash[3];
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      if (rawY) {
        const fullY = rawY.length === 2 ? 2000 + Number(rawY) : Number(rawY);
        dataInicio = `${fullY}-${pad2(m)}-${pad2(d)}`;
      } else {
        dataInicio = computeNextExplicitDayMonth(d, m, todayStr);
      }
      diaDoMes = d;
      remainder = remainder.replace(explicitSlash[0], ' ');
    }
  } else if (explicitMonthWord) {
    const d = Number(explicitMonthWord[1]);
    const mKey = stripAccents(explicitMonthWord[2]);
    const m = MONTH_MAP[mKey];
    const rawY = explicitMonthWord[3];
    if (d >= 1 && d <= 31 && m) {
      if (rawY) {
        dataInicio = `${Number(rawY)}-${pad2(m)}-${pad2(d)}`;
      } else {
        dataInicio = computeNextExplicitDayMonth(d, m, todayStr);
      }
      diaDoMes = d;
      remainder = remainder.replace(explicitMonthWord[0], ' ');
    }
  } else {
    // "todo dia 1", "no dia 15", "dia 1", "para dia 10"
    const dayOnlyMatch = remainder.match(
      /\b(?:todo\s+dia|todos?\s+os?\s+dias?|no\s+dia|para\s+o\s+dia|para\s+dia|pro\s+dia|dia)\s+(\d{1,2})\b/i
    );
    if (dayOnlyMatch) {
      const d = Number(dayOnlyMatch[1]);
      if (d >= 1 && d <= 31) {
        diaDoMes = d;
        dataInicio = getNextMonthlyOccurrenceDate(d, todayStr);
        // "todo dia 1" implica recorrência mensal mesmo sem "todo mês"
        if (/^todo\s+dia\b/i.test(dayOnlyMatch[0]) && recorrencia === 'nenhuma') {
          recorrencia = 'mensal';
          recorrenteContinuo = true;
        }
        remainder = remainder.replace(dayOnlyMatch[0], ' ');
      }
    }
  }

  // Datas relativas
  if (!dataInicio) {
    if (/\bdepois\s+de\s+amanha\b/.test(norm)) {
      dataInicio = addDays(todayStr, 2);
      remainder = remainder.replace(/\bdepois\s+de\s+amanh[ãa](?=\s|$|[,.!?])/gi, ' ');
    } else if (/\bamanha\b/.test(norm)) {
      dataInicio = addDays(todayStr, 1);
      remainder = remainder.replace(/\bamanh[ãa](?=\s|$|[,.!?])/gi, ' ');
    } else if (/\bhoje\b/.test(norm)) {
      dataInicio = todayStr;
      remainder = remainder.replace(/\bhoje\b/gi, ' ');
    } else if (/\bsemana\s+que\s+vem\b/.test(norm)) {
      dataInicio = addDays(todayStr, 7);
      remainder = remainder.replace(/\b(?:na\s+)?semana\s+que\s+vem\b/gi, ' ');
    } else if (/\bmes\s+que\s+vem\b/.test(norm)) {
      dataInicio = addMonthsLocal(todayStr, 1);
      remainder = remainder.replace(/\b(?:no\s+)?m[êe]s\s+que\s+vem\b/gi, ' ');
    }
  }

  // 7. Garante dataInicio válida para recorrências sem data explícita
  if (recorrencia === 'mensal') {
    if (!diaDoMes) {
      diaDoMes = dataInicio ? Number(dataInicio.split('-')[2]) : now.getDate();
    }
    if (!dataInicio) {
      dataInicio = getNextMonthlyOccurrenceDate(diaDoMes, todayStr);
    }
  } else if (recorrencia === 'semanal') {
    if (diasSemanaRecorrentes.length > 0 && !dataInicio) {
      dataInicio = getNextWeeklyOccurrenceDate(diasSemanaRecorrentes, todayStr, false);
    } else if (!dataInicio) {
      dataInicio = todayStr;
    }
  } else if ((recorrencia === 'diaria' || recorrencia === 'anual') && !dataInicio) {
    dataInicio = todayStr;
  }

  // Se mencionou apenas 1 dia da semana isolado (ex.: "audiência na sexta") sem recorrência
  if (recorrencia === 'nenhuma' && !dataInicio && foundWeekdays.length === 1) {
    dataInicio = getNextWeeklyOccurrenceDate([foundWeekdays[0].num], todayStr, false);
    remainder = remainder.replace(
      /\b(?:n[ao]\s+|pr[óo]xim[ao]\s+)?(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?:[\s-]feira)?\b/gi,
      ' '
    );
  }

  return {
    dataInicio,
    horario,
    recorrencia,
    ...(recorrencia === 'mensal' && diaDoMes ? { diaDoMes } : {}),
    diasSemanaRecorrentes,
    diasSemanaNomes,
    recorrenteContinuo,
    remainderText: remainder.replace(/\s+/g, ' ').trim(),
  };
}
