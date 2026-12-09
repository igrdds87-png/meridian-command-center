import {
  getAllAcademicPdfDocuments,
  loadAllData,
  updatePdfExtractedText,
  type MeridianSnapshot,
} from '../../database/repositories';
import type { StoredPdfDocument } from '../../database/types';
import {
  calculateMonthSummary,
  formatCurrency,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../../modules/finance/financeEngine';
import { formatRecurrenceSummary, pad2 } from '../../utils/dates';
import {
  extractTextFromPdfRecord,
  selectRelevantPdfContext,
  type StoredPdfRecord,
} from './pdfTextExtractor';

function toISODateLocal(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function diffDaysFromToday(isoDate?: string, today: Date = new Date()): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return null;
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target.getTime() - base.getTime()) / (1000 * 60 * 60 * 24));
}

function rotuloDataRelativa(isoDate?: string, today: Date = new Date()): string {
  const diff = diffDaysFromToday(isoDate, today);
  if (diff === null) return 'sem data';
  if (diff < 0) return `ATRASADO há ${Math.abs(diff)} dia(s)`;
  if (diff === 0) return 'HOJE';
  if (diff === 1) return 'AMANHÃ';
  if (diff === 2) return 'DEPOIS DE AMANHÃ';
  return `em ${diff} dias`;
}

function buildDueDateForMonth(monthKey: string, diaVencimento: number | null): string {
  if (!diaVencimento || diaVencimento < 1) return '';
  const [y, m] = monthKey.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return `${y}-${pad2(m)}-${pad2(Math.min(diaVencimento, lastDay))}`;
}

export interface FullMeridianContextResult {
  contextText: string;
  availableReminderLists: string[];
}

export async function buildFullMeridianContext(
  userQuery: string,
  now: Date = new Date(),
  options?: {
    snapshot?: MeridianSnapshot;
    pdfDocs?: StoredPdfDocument[];
    persistExtractedText?: (id: string, text: string) => Promise<void>;
  }
): Promise<FullMeridianContextResult> {
  const hojeISO = toISODateLocal(now);
  const amanhaDate = new Date(now);
  amanhaDate.setDate(now.getDate() + 1);
  const amanhaISO = toISODateLocal(amanhaDate);
  const diaSemana = now.toLocaleDateString('pt-BR', { weekday: 'long' });
  const horaAtual = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const currentMonth = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;

  // 1. Snapshot completo de todos os stores ativos (!deletedAt)
  const snapshot = options?.snapshot || (await loadAllData());
  const activeLists = snapshot.reminderLists.filter((l) => !l.deletedAt);
  const availableReminderLists = activeLists.map((l) => l.name);
  const listMap = new Map<string, string>(activeLists.map((l) => [l.id, l.name]));

  // 2. LEMBRETES ATIVOS (TODOS, ordenados cronologicamente, com resolução obrigatória de listId -> nome)
  const activeReminders = snapshot.reminders
    .filter((r) => !r.completed && !r.deletedAt)
    .sort((a, b) => {
      const da = a.date || '9999-12-31';
      const db = b.date || '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return (a.time || '99:99').localeCompare(b.time || '99:99');
    });

  const remindersLines =
    activeReminders.length > 0
      ? activeReminders.map((r) => {
          const nomeLista = listMap.get(r.listId) || 'Geral';
          const rel = rotuloDataRelativa(r.date, now);
          const datePart = r.date ? `${r.date} (${rel})` : 'sem data';
          const timePart = r.time ? ` às ${r.time}` : '';
          const recText = formatRecurrenceSummary(r.recurrence, r.recurrenceConfig);
          const recPart = recText !== 'Não repetir' ? ` | Recorrência: ${recText}` : '';
          const descPart = r.description ? ` | Detalhes: ${r.description}` : '';
          return `- [Lista: ${nomeLista}] ${r.title} | Data: ${datePart}${timePart}${recPart}${descPart} | Prioridade: ${r.priority}`;
        })
      : ['- Nenhum lembrete ativo pendente.'];

  // 3. FINANÇAS COMPLETAS DO MÊS (Resumo + Contas discriminadas + Cartão & Mãe)
  const monthIncome = getIncomeForMonth(snapshot.finance.incomeConfig, currentMonth);
  const monthItems = getExpensesForMonth(
    snapshot.finance.expenses,
    currentMonth,
    snapshot.finance.statuses
  );
  const monthSummary = calculateMonthSummary(monthItems, monthIncome);

  const igorItems = monthItems
    .filter((it) => it.responsavel === 'Igor')
    .sort((a, b) => (a.diaVencimento || 31) - (b.diaVencimento || 31));
  const maeItems = monthItems
    .filter((it) => it.responsavel === 'Mãe')
    .sort((a, b) => (a.diaVencimento || 31) - (b.diaVencimento || 31));

  const formatFinanceRow = (it: (typeof monthItems)[number]) => {
    const dueIso = buildDueDateForMonth(currentMonth, it.diaVencimento);
    const dueRel = dueIso ? `${dueIso} (${rotuloDataRelativa(dueIso, now)})` : 'sem vencimento';
    const parc =
      it.totalParcelas > 1 ? ` | Parcela ${pad2(it.parcelaAtual || 1)}/${pad2(it.totalParcelas)}` : '';
    const status = it.pago ? 'Pago' : 'PENDENTE';
    return `- [${status}] ${it.nome} | Valor: ${formatCurrency(it.valor)} | Vencimento: ${dueRel} | Categoria: ${it.categoria} | Tipo: ${it.tipo === 'cartao' ? 'Cartão' : 'Minhas Contas'}${parc}`;
  };

  const financeLines = [
    `Resumo (${currentMonth}): Entradas totais ${formatCurrency(monthSummary.totalEntradas)} (Salário ${formatCurrency(monthIncome.salario)} + Extra ${formatCurrency(monthIncome.extra)}) | Já pago (Igor): ${formatCurrency(monthSummary.totalIgorPago)} (${monthSummary.igorPaidCount}/${monthSummary.igorTotalCount} contas) | Falta pagar (Igor): ${formatCurrency(monthSummary.totalIgorPendente)} | Saldo livre previsto: ${formatCurrency(monthSummary.saldoPrevisto)}`,
    'Contas e Despesas do Senhor Igor neste mês:',
    ...(igorItems.length > 0 ? igorItems.map(formatFinanceRow) : ['- Nenhuma conta cadastrada neste mês.']),
  ];

  if (maeItems.length > 0) {
    const totalMae = maeItems.reduce((acc, it) => acc + it.valor, 0);
    const totalMaePendente = maeItems.filter((it) => !it.pago).reduce((acc, it) => acc + it.valor, 0);
    financeLines.push(
      `Cartão & Mãe (${currentMonth}): Total ${formatCurrency(totalMae)} | Pendente: ${formatCurrency(totalMaePendente)}`,
      ...maeItems.map(formatFinanceRow)
    );
  }

  // 4. AGENDA COMPLETA (hoje, amanhã e próximos 90 dias + últimos 7 dias)
  const limitFuture = new Date(now);
  limitFuture.setDate(now.getDate() + 90);
  const limitFutureISO = toISODateLocal(limitFuture);
  const limitPast = new Date(now);
  limitPast.setDate(now.getDate() - 7);
  const limitPastISO = toISODateLocal(limitPast);

  const agendaEvents = snapshot.calendarEvents
    .filter((ev) => ev.date >= limitPastISO && ev.date <= limitFutureISO)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
    });

  const agendaLines =
    agendaEvents.length > 0
      ? agendaEvents.map((ev) => {
          const rel = rotuloDataRelativa(ev.date, now);
          const timePart = ev.allDay ? 'Dia inteiro' : ev.startTime ? `${ev.startTime}${ev.endTime ? `-${ev.endTime}` : ''}` : 'sem hora';
          const locPart = ev.location ? ` | Local: ${ev.location}` : '';
          const notesPart = ev.notes || ev.description ? ` | Obs: ${ev.notes || ev.description}` : '';
          return `- ${ev.date} (${rel}) | ${timePart} | ${ev.title} [${ev.category}]${locPart}${notesPart}`;
        })
      : ['- Nenhum compromisso agendado nos próximos 90 dias.'];

  // 5. FACULDADE + LEITURA REAL E CACHE DE PDFs (CALENDÁRIO ACADÊMICO, ETC.)
  const subjectMap = new Map(snapshot.academicSubjects.map((s) => [s.id, s.name]));
  const academicLines: string[] = [];

  if (snapshot.academicSubjects.length > 0) {
    academicLines.push(
      'Disciplinas:',
      ...snapshot.academicSubjects.map(
        (s) =>
          `- ${s.name}${s.professor ? ` (Prof. ${s.professor})` : ''}${s.schedule ? ` | Horário: ${s.schedule}` : ''}${s.semester ? ` | Semestre: ${s.semester}` : ''}`
      )
    );
  }

  const academicActs = snapshot.academicActivities
    .filter((a) => a.status !== 'Cancelado')
    .sort((a, b) => (a.dueDate || a.date || '9999').localeCompare(b.dueDate || b.date || '9999'));

  if (academicActs.length > 0) {
    academicLines.push(
      'Provas, Trabalhos e Entregas:',
      ...academicActs.map((a) => {
        const dt = a.dueDate || a.date;
        const rel = rotuloDataRelativa(dt, now);
        const subj = a.subjectId ? subjectMap.get(a.subjectId) || '' : '';
        return `- [${a.status}] ${a.type}: ${a.title}${subj ? ` (${subj})` : ''} | Data: ${dt ? `${dt} (${rel})` : 'sem data'}${a.time ? ` às ${a.time}` : ''}${a.notes ? ` | Obs: ${a.notes}` : ''}`;
      })
    );
  } else {
    academicLines.push('Provas, Trabalhos e Entregas: nenhuma atividade cadastrada.');
  }

  let pdfRecords: StoredPdfDocument[] = [];
  if (options?.pdfDocs) {
    pdfRecords = options.pdfDocs;
  } else {
    try {
      pdfRecords = await getAllAcademicPdfDocuments();
    } catch {
      pdfRecords = snapshot.officialCalendarPdf ? [snapshot.officialCalendarPdf] : [];
    }
    if (pdfRecords.length === 0 && snapshot.officialCalendarPdf) {
      pdfRecords = [snapshot.officialCalendarPdf];
    }
  }

  const persistPdfText = options?.persistExtractedText || updatePdfExtractedText;
  const extractedDocs: Array<{ titulo: string; texto: string }> = [];

  for (const pdf of pdfRecords) {
    const titulo = pdf.filename || pdf.id;
    const hadCached = Boolean(pdf.extractedText && pdf.extractedText.trim().length > 20);
    const texto = await extractTextFromPdfRecord(pdf as StoredPdfRecord);
    if (texto) {
      extractedDocs.push({ titulo, texto });
      if (!hadCached) {
        try {
          await persistPdfText(pdf.id, texto);
        } catch {
          // ignora erro de cache oportunista
        }
      }
    }
  }

  const pdfContext = selectRelevantPdfContext(extractedDocs, userQuery, 11000);
  academicLines.push('Conteúdo real dos PDFs salvos:', pdfContext);

  // 6. VIAGEM (ROTEIRO COMPLETO DIA A DIA + PENDÊNCIAS)
  const tripLines: string[] = [];
  if (snapshot.trips && snapshot.trips.length > 0) {
    for (const trip of snapshot.trips) {
      tripLines.push(`Viagem: ${trip.title} (${trip.dateRange})`);
      if (trip.quickNotes) {
        tripLines.push(`Notas gerais da viagem: ${trip.quickNotes}`);
      }
      const pendingItems: string[] = [];
      for (const day of trip.days) {
        tripLines.push(
          `  Dia ${day.dayNumber} — ${day.title}${day.date ? ` (${day.date})` : ''}${day.subtitle ? ` | ${day.subtitle}` : ''}:`
        );
        for (const act of day.activities) {
          const st = act.completed ? 'Concluído' : 'Pendente';
          if (!act.completed) pendingItems.push(`Dia ${day.dayNumber}: ${act.title}`);
          tripLines.push(
            `    - [${st}] ${act.timeRange ? `${act.timeRange} ` : ''}${act.title}${act.address ? ` | Local: ${act.address}` : ''}${act.estimatedCost ? ` | Custo: ${act.estimatedCost}` : ''}${act.notes ? ` | Obs: ${act.notes}` : ''}`
          );
        }
      }
      tripLines.push(
        `Pendências da viagem (${pendingItems.length}): ${pendingItems.slice(0, 12).join('; ') || 'nenhuma'}`
      );
    }
  } else {
    tripLines.push('- Nenhum roteiro de viagem cadastrado.');
  }

  // 7. DOSSIÊ CONSOLIDADO
  const contextText = [
    `[DATA/HORA ATUAL]: ${diaSemana}, ${hojeISO} às ${horaAtual} (Amanhã é ${amanhaISO})`,
    ``,
    `[LISTAS DE LEMBRETES DISPONÍVEIS]: ${JSON.stringify(availableReminderLists)}`,
    ``,
    `[LEMBRETES ATIVOS (TODOS, ORDENADOS POR DATA)]:`,
    ...remindersLines,
    ``,
    `[FINANÇAS DO MÊS (RESUMO + CONTAS DISCRIMINADAS)]:`,
    ...financeLines,
    ``,
    `[AGENDA DE COMPROMISSOS]:`,
    ...agendaLines,
    ``,
    `[FACULDADE — EVENTOS E CONTEÚDO REAL DOS PDFs]:`,
    ...academicLines,
    ``,
    `[VIAGEM — ROTEIRO E PENDÊNCIAS]:`,
    ...tripLines,
  ].join('\n');

  return {
    contextText,
    availableReminderLists,
  };
}
