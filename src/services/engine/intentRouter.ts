import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  deleteCalendarEvent,
  deleteReminder,
  deleteReminderList,
  loadAllData,
  saveCalendarEvent,
  saveFinanceData,
  saveReminder,
  saveReminderList,
  toggleReminderCompleted,
  type MeridianSnapshot,
} from '../../database/repositories';
import type {
  CalendarEvent,
  FinanceData,
  FinanceExpense,
  RecurrenceConfig,
  RecurrenceRule,
  Reminder,
  ReminderList,
} from '../../database/types';
import {
  calculateMonthSummary,
  formatCurrency,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../../modules/finance/financeEngine';
import {
  addDays,
  formatBrDate,
  formatLocalDate,
  formatRecurrenceSummary,
  formatWeeklyRecurrenceLabel,
  getGreetingByHour,
  getNextWeeklyOccurrenceDate,
  isDateOverdue,
} from '../../utils/dates';
import {
  extractAgendaEntities,
  extractFinanceEntities,
  extractReminderEntities,
} from './entityExtractor';
import { normalizeSpokenInput, stripAccents } from './normalizer';
import {
  formatAgendaCreatedReply,
  formatExpenseCreatedReply,
  formatFallbackGuidance,
  formatIncomeCreatedReply,
  formatReminderCreatedReply,
  sanitizeReplyText,
} from './offlineResponder';

try {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
} catch {
  // ambiente Node/Vitest sem worker URL
}

export interface MeridianEngineResult {
  reply: string;
  actionSummary?: string;
  undo?: () => Promise<void>;
  intent?: string;
  data?: Record<string, unknown>;
}

export interface MeridianEngineAdapter {
  loadAllData: () => Promise<MeridianSnapshot>;
  saveReminder: (
    input: Omit<Reminder, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: number }
  ) => Promise<Reminder>;
  deleteReminder: (id: string) => Promise<void>;
  toggleReminderCompleted: (
    reminder: Reminder
  ) => Promise<{ updated: Reminder; spawned?: Reminder }>;
  saveReminderList: (
    name: string,
    color?: ReminderList['color'],
    id?: string
  ) => Promise<ReminderList>;
  deleteReminderList: (id: string) => Promise<number>;
  saveFinanceData: (finance: FinanceData) => Promise<void>;
  saveCalendarEvent: (
    input: Omit<CalendarEvent, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: number;
    }
  ) => Promise<CalendarEvent>;
  deleteCalendarEvent: (id: string) => Promise<void>;
  extractPdfText?: (buffer: ArrayBuffer) => Promise<string>;
}

async function defaultExtractPdfText(buffer: ArrayBuffer): Promise<string> {
  try {
    const copy = new Uint8Array(buffer.slice(0));
    const doc = await pdfjsLib.getDocument({ data: copy }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) pages.push(`Página ${i}: ${text}`);
    }
    void doc.cleanup();
    return pages.join('\n');
  } catch {
    return '';
  }
}

export const defaultEngineAdapter: MeridianEngineAdapter = {
  loadAllData,
  saveReminder,
  deleteReminder,
  toggleReminderCompleted,
  saveReminderList,
  deleteReminderList,
  saveFinanceData,
  saveCalendarEvent,
  deleteCalendarEvent,
  extractPdfText: defaultExtractPdfText,
};

function findBestReminderMatch(reminders: Reminder[], query: string, onlyOpen = false): Reminder | null {
  const qNorm = stripAccents(query);
  if (!qNorm) return null;
  const tokens = qNorm.split(' ').filter((t) => t.length >= 2);
  const pool = onlyOpen ? reminders.filter((r) => !r.completed) : reminders;

  let best: Reminder | null = null;
  let bestScore = 0;

  for (const r of pool) {
    const titleNorm = stripAccents(r.title);
    if (titleNorm === qNorm) return r;
    let score = 0;
    if (titleNorm.includes(qNorm) || qNorm.includes(titleNorm)) score += 10;
    for (const tok of tokens) {
      if (titleNorm.includes(tok)) score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }

  return bestScore > 0 ? best : null;
}

function searchPdfPassages(pdfText: string, query: string): string[] {
  const stopWords = new Set([
    'busca',
    'buscar',
    'procure',
    'procura',
    'procurar',
    'nos',
    'nas',
    'pdf',
    'pdfs',
    'sobre',
    'que',
    'tem',
    'para',
    'com',
    'dos',
    'das',
    'uma',
    'arquivo',
    'calendario',
    'faculdade',
  ]);
  const terms = stripAccents(query)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w));

  if (terms.length === 0) return [];

  const chunks = pdfText
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);

  const scored = chunks
    .map((chunk) => {
      const normChunk = stripAccents(chunk);
      let score = 0;
      for (const term of terms) {
        if (normChunk.includes(term)) score += 4;
      }
      return { chunk, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  return scored.map((s) => s.chunk.slice(0, 220));
}

export async function runMeridianOfflineEngine(
  userMessage: string,
  options?: { now?: Date; adapter?: MeridianEngineAdapter }
): Promise<MeridianEngineResult> {
  const now = options?.now || new Date();
  const adapter = options?.adapter || defaultEngineAdapter;
  const todayStr = formatLocalDate(now);
  const tomorrowStr = addDays(todayStr, 1);
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const { cleaned, normalized } = normalizeSpokenInput(userMessage);
  if (!normalized) {
    return { reply: formatFallbackGuidance(), intent: 'empty' };
  }

  const snapshot = await adapter.loadAllData();
  const listNameById = new Map(snapshot.reminderLists.map((l) => [l.id, l.name]));

  // =========================================================================
  // 1. BRIEFING CONSOLIDADO ("bom dia", "resumo do dia", "como está minha semana")
  // =========================================================================
  if (
    /^(?:bom dia|boa tarde|boa noite)\b/.test(normalized) ||
    /\b(?:resumo do dia|briefing|como esta minha semana|como esta meu dia|resumo geral|panorama)\b/.test(
      normalized
    )
  ) {
    const overdueRems = snapshot.reminders.filter(
      (r) => !r.completed && Boolean(r.date && isDateOverdue(r.date, r.time))
    );
    const todayRems = snapshot.reminders.filter((r) => !r.completed && r.date === todayStr);
    const todayEvts = snapshot.calendarEvents.filter((e) => e.date === todayStr);
    const todayActs = snapshot.academicActivities.filter(
      (a) => a.status !== 'Concluído' && a.status !== 'Cancelado' && (a.dueDate || a.date) === todayStr
    );
    const income = getIncomeForMonth(snapshot.finance.incomeConfig, currentMonth);
    const items = getExpensesForMonth(snapshot.finance.expenses, currentMonth, snapshot.finance.statuses);
    const sum = calculateMonthSummary(items, income);

    const parts: string[] = [`${getGreetingByHour(now)}. Aqui está o panorama atual:`];
    if (overdueRems.length > 0) {
      parts.push(
        `Lembretes atrasados (${overdueRems.length}): ${overdueRems.map((r) => r.title).join(', ')}.`
      );
    }
    if (todayRems.length > 0) {
      parts.push(`Lembretes de hoje: ${todayRems.map((r) => r.title).join(', ')}.`);
    }
    if (todayEvts.length > 0) {
      parts.push(
        `Agenda hoje: ${todayEvts.map((e) => `${e.title}${e.startTime ? ` às ${e.startTime}` : ''}`).join(', ')}.`
      );
    } else {
      parts.push('Agenda de hoje livre de compromissos.');
    }
    if (todayActs.length > 0) {
      parts.push(`Faculdade hoje: ${todayActs.map((a) => a.title).join(', ')}.`);
    }
    parts.push(
      `Finanças em ${currentMonth}: saldo previsto de ${formatCurrency(sum.saldoPrevisto)} e ${formatCurrency(sum.totalIgorPendente)} pendentes.`
    );

    return {
      reply: sanitizeReplyText(parts.join(' ')),
      intent: 'briefing',
    };
  }

  // =========================================================================
  // 2. CONCLUIR / MARCAR LEMBRETE COMO FEITO
  // =========================================================================
  if (
    /\b(?:marca|marcar|marque|concluir|conclui|finalizar|finaliza|fechar)\b/.test(normalized) &&
    /\b(?:feito|feita|concluido|concluida|lembrete)\b/.test(normalized) &&
    !/\b(?:conta|fatura|paga|pago)\b/.test(normalized)
  ) {
    const query = cleaned
      .replace(
        /\b(?:marca|marcar|marque|concluir|conclui|finalizar|finaliza|o\s+lembrete|lembrete|como\s+feito|como\s+feita|como\s+conclu[íi]do|como\s+conclu[íi]da|feito|conclu[íi]do)\b/gi,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();

    const target = findBestReminderMatch(snapshot.reminders, query, true);
    if (!target) {
      return {
        reply: sanitizeReplyText(
          `Não encontrei nenhum lembrete em aberto correspondente a "${query || cleaned}", Senhor Igor.`
        ),
        intent: 'complete_reminder_not_found',
      };
    }

    const res = await adapter.toggleReminderCompleted(target);
    const nextPart = res.spawned?.date
      ? ` Próxima repetição agendada para ${formatBrDate(res.spawned.date)}.`
      : '';
    const summary = `Lembrete "${target.title}" marcado como concluído, Senhor Igor.${nextPart}`;
    return {
      reply: sanitizeReplyText(summary),
      actionSummary: summary,
      intent: 'complete_reminder',
      undo: async () => {
        await adapter.saveReminder(target);
        if (res.spawned) {
          await adapter.deleteReminder(res.spawned.id);
        }
      },
    };
  }

  // =========================================================================
  // 3. EXCLUIR LEMBRETE
  // =========================================================================
  if (
    /\b(?:apaga|apagar|apague|exclui|excluir|deleta|deletar|remove|remover)\b/.test(normalized) &&
    /\b(?:lembrete|tarefa)\b/.test(normalized)
  ) {
    const query = cleaned
      .replace(/\b(?:apaga|apagar|apague|exclui|excluir|deleta|deletar|remove|remover|o|a|lembrete|tarefa)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const target = findBestReminderMatch(snapshot.reminders, query, false);
    if (!target) {
      return {
        reply: sanitizeReplyText(
          `Não localizei o lembrete "${query || cleaned}" para exclusão, Senhor Igor.`
        ),
        intent: 'delete_reminder_not_found',
      };
    }
    await adapter.deleteReminder(target.id);
    const summary = `Lembrete "${target.title}" removido, Senhor Igor.`;
    return {
      reply: sanitizeReplyText(summary),
      actionSummary: summary,
      intent: 'delete_reminder',
      undo: async () => {
        await adapter.saveReminder(target);
      },
    };
  }

  // =========================================================================
  // 4. MARCAR CONTA COMO PAGA (FINANÇAS)
  // =========================================================================
  if (
    /\b(?:marca|marcar|marque|paguei|dar baixa)\b/.test(normalized) &&
    /\b(?:como paga|como pago|conta|fatura)\b/.test(normalized) &&
    !extractFinanceEntities(cleaned, now)
  ) {
    const query = stripAccents(
      cleaned.replace(
        /\b(?:marca|marcar|marque|a\s+conta|conta|como\s+paga|como\s+pago|paga|pago|fatura|de)\b/gi,
        ' '
      )
    );
    const match = snapshot.finance.expenses.find((e) => stripAccents(e.nome).includes(query));
    if (match && query) {
      const prevFinance = structuredClone(snapshot.finance);
      const key = `${match.id}_${currentMonth}`;
      await adapter.saveFinanceData({
        ...snapshot.finance,
        statuses: {
          ...snapshot.finance.statuses,
          [key]: 'pago',
        },
      });
      const summary = `Conta "${match.nome}" marcada como paga em ${currentMonth}, Senhor Igor.`;
      return {
        reply: sanitizeReplyText(summary),
        actionSummary: summary,
        intent: 'mark_bill_paid',
        undo: async () => {
          await adapter.saveFinanceData(prevFinance);
        },
      };
    }
  }

  // =========================================================================
  // 5. LANÇAMENTO FINANCEIRO (DESPESA / PARCELAMENTO / RECEITA)
  // =========================================================================
  const isFinanceWrite =
    /\b(?:gastei|paguei|comprei|recebi|ganhei|entrou|lanca|lancar|registrar\s+(?:despesa|gasto|receita|entrada))\b/.test(
      normalized
    );

  if (isFinanceWrite) {
    const fin = extractFinanceEntities(cleaned, now);
    if (fin) {
      const prevFinance = structuredClone(snapshot.finance);
      const tipoReceita: 'salario' | 'extra' = /\bsalario\b/.test(normalized) ? 'salario' : 'extra';

      if (fin.tipo === 'receita') {
        const prevOverride = snapshot.finance.incomeConfig.overrides[currentMonth] || {};
        const prevValue =
          prevOverride[tipoReceita] ??
          snapshot.finance.incomeConfig.defaults[tipoReceita] ??
          0;
        const nextValue =
          tipoReceita === 'salario' ? fin.valor : Number((prevValue + fin.valor).toFixed(2));

        await adapter.saveFinanceData({
          ...snapshot.finance,
          incomeConfig: {
            ...snapshot.finance.incomeConfig,
            overrides: {
              ...snapshot.finance.incomeConfig.overrides,
              [currentMonth]: {
                ...prevOverride,
                [tipoReceita]: nextValue,
              },
            },
          },
        });

        const reply = formatIncomeCreatedReply(fin.descricao, fin.valor, tipoReceita, currentMonth);
        return {
          reply,
          actionSummary: reply,
          intent: 'create_income',
          data: { ...fin, mes: currentMonth },
          undo: async () => {
            await adapter.saveFinanceData(prevFinance);
          },
        };
      }

      const responsavel: 'Igor' | 'Mãe' = /\b(?:mae|mãe)\b/i.test(cleaned) ? 'Mãe' : 'Igor';
      const tipoDespesa: 'fixo' | 'cartao' =
        fin.parcelas > 1 || /\bcart[ãa]o\b/i.test(cleaned) ? 'cartao' : 'fixo';
      const diaVencimento = Number(fin.data.split('-')[2]) || now.getDate();
      const valorParcela = Number((fin.valor / fin.parcelas).toFixed(2));
      const newExpense: FinanceExpense = {
        id: `exp-offline-${Date.now()}`,
        nome: fin.descricao,
        categoria: fin.categoria,
        valor: valorParcela,
        diaVencimento,
        responsavel,
        tipo: tipoDespesa,
        recorrente: false,
        parcelaInicial: 1,
        totalParcelas: fin.parcelas,
        mesInicio: fin.data.slice(0, 7) || currentMonth,
        mesesExcluidos: [],
        mesFim: null,
      };

      await adapter.saveFinanceData({
        ...snapshot.finance,
        expenses: [...snapshot.finance.expenses, newExpense],
      });

      const reply = formatExpenseCreatedReply(
        fin.descricao,
        fin.valor,
        fin.parcelas,
        fin.categoria,
        tipoDespesa
      );
      return {
        reply,
        actionSummary: reply,
        intent: 'create_expense',
        data: { ...fin, expense: newExpense },
        undo: async () => {
          await adapter.saveFinanceData(prevFinance);
        },
      };
    }
  }

  // =========================================================================
  // 6. CRIAR COMPROMISSO NA AGENDA
  // =========================================================================
  const isAgendaWrite =
    /^(?:agenda|agendar|agende|marca|marcar|marque|cria|criar|adiciona|adicionar)\b/.test(normalized) &&
    /\b(?:reuniao|audiencia|consulta|compromisso|evento|orientador|dentista|medico|jantar|encontro|entrevista|na agenda)\b/.test(
      normalized
    );

  if (isAgendaWrite) {
    const ag = extractAgendaEntities(cleaned, now);
    const saved = await adapter.saveCalendarEvent({
      title: ag.titulo,
      description: '',
      date: ag.data,
      startTime: ag.horaInicio,
      endTime: '',
      allDay: !ag.horaInicio,
      location: ag.local,
      category: ag.categoria,
      notes: '',
    });

    const reply = formatAgendaCreatedReply(saved.title, saved.date, saved.startTime, saved.location);
    return {
      reply,
      actionSummary: reply,
      intent: 'create_agenda_event',
      data: { event: saved },
      undo: async () => {
        await adapter.deleteCalendarEvent(saved.id);
      },
    };
  }

  // =========================================================================
  // 7. CRIAR LEMBRETE (PARSER SUBTRATIVO + ROTEAMENTO EXATO DE LISTA)
  // =========================================================================
  const isReminderWrite =
    /^(?:adicionar|adiciona|adicione|criar|cria|crie|colocar|coloca|coloque|botar|bota|bote|lembrar|lembra|lembre|me lembra|me lembre|anotar|anota|anote|inserir|insere)\b/.test(
      normalized
    ) ||
    /\b(?:novo lembrete|cria um lembrete|criar lembrete|adiciona na lista|coloca na lista|na lista\s+(?:de\s+)?)\b/.test(
      normalized
    ) &&
      !/^(?:mostra|mostrar|exibe|exibir|ver|quais|qual|lista\s+os|o\s+que)\b/.test(normalized);

  if (isReminderWrite) {
    const existingListNames = snapshot.reminderLists.map((l) => l.name);
    const extracted = extractReminderEntities(cleaned, existingListNames, now);

    const targetListKey = stripAccents(extracted.lista || 'Geral');
    const matchedList = snapshot.reminderLists.find((l) => stripAccents(l.name) === targetListKey);

    let listId = matchedList?.id || null;
    let listName = matchedList?.name || extracted.lista || 'Geral';
    let createdNewListId: string | null = null;

    if (!listId) {
      const created = await adapter.saveReminderList(listName, 'graphite');
      listId = created.id;
      listName = created.name;
      createdNewListId = created.id;
    }

    const weekdayNameToNum: Record<string, number> = {
      domingo: 0,
      segunda: 1,
      terca: 2,
      quarta: 3,
      quinta: 4,
      sexta: 5,
      sabado: 6,
    };
    const weekdayNums = Array.from(
      new Set(
        (extracted.diasSemanaRecorrentes || [])
          .map((d) => weekdayNameToNum[stripAccents(d)])
          .filter((n): n is number => Number.isInteger(n))
      )
    );

    const ruleMap: Record<typeof extracted.recorrencia, RecurrenceRule> = {
      nenhuma: 'Nenhuma',
      diaria: 'Diária',
      semanal: 'Semanal',
      mensal: 'Mensal',
      anual: 'Anual',
    };

    const recurrenceConfig: RecurrenceConfig =
      extracted.recorrencia === 'mensal'
        ? {
            frequency: 'monthly',
            ...(extracted.diaDoMes ? { dayOfMonth: extracted.diaDoMes } : {}),
          }
        : extracted.recorrencia === 'semanal'
          ? { frequency: 'weekly', weekdays: weekdayNums }
          : extracted.recorrencia === 'diaria'
            ? { frequency: 'daily' }
            : extracted.recorrencia === 'anual'
              ? { frequency: 'yearly' }
              : { frequency: 'none' };

    const finalDate =
      extracted.recorrencia === 'semanal' && weekdayNums.length > 0
        ? getNextWeeklyOccurrenceDate(weekdayNums, todayStr, false)
        : extracted.dataInicio;

    const prioMap: Record<typeof extracted.prioridade, Reminder['priority']> = {
      baixa: 'Baixa',
      normal: 'Normal',
      alta: 'Alta',
    };

    const saved = await adapter.saveReminder({
      title: extracted.titulo || 'Lembrete',
      description:
        extracted.valor != null && extracted.valor > 0
          ? `Valor: ${formatCurrency(extracted.valor)}`
          : '',
      date: finalDate,
      time: extracted.horario || '',
      priority: prioMap[extracted.prioridade],
      listId,
      recurrence: ruleMap[extracted.recorrencia],
      recurrenceConfig,
      ...(extracted.diaDoMes ? { diaDoMes: extracted.diaDoMes } : {}),
      ...(weekdayNums.length > 0 ? { diasSemanaRecorrentes: weekdayNums } : {}),
      ...(extracted.recorrenteContinuo ? { recorrenteContinuo: true } : {}),
      completed: false,
      completedAt: null,
    });

    const reply = formatReminderCreatedReply(
      { ...extracted, dataInicio: finalDate },
      listName,
      weekdayNums
    );
    return {
      reply,
      actionSummary: reply,
      intent: 'create_reminder',
      data: {
        reminder: saved,
        extracted: { ...extracted, dataInicio: finalDate },
        lista: listName,
      },
      undo: async () => {
        await adapter.deleteReminder(saved.id);
        if (createdNewListId) {
          await adapter.deleteReminderList(createdNewListId);
        }
      },
    };
  }

  // =========================================================================
  // 8. CONSULTA: VIAGEM / ROTEIRO
  // =========================================================================
  if (
    /\b(?:viagem|roteiro|recife|joao pessoa|jampa|jantar no dia|dia \d+ da viagem|hospedagem)\b/.test(
      normalized
    )
  ) {
    const activeTrip = snapshot.trips[0];
    if (!activeTrip) {
      return {
        reply: sanitizeReplyText('Não há nenhum roteiro de viagem cadastrado no momento, Senhor Igor.'),
        intent: 'query_trip_empty',
      };
    }

    const dayMatch = normalized.match(/\bdia\s+(\d{1,2})\b/);
    if (dayMatch) {
      const dayNum = Number(dayMatch[1]);
      const dayObj = activeTrip.days.find((d) => d.dayNumber === dayNum);
      if (!dayObj) {
        return {
          reply: sanitizeReplyText(
            `Não encontrei o dia ${dayNum} no roteiro "${activeTrip.title}", Senhor Igor.`
          ),
          intent: 'query_trip_day_not_found',
        };
      }

      // Filtro específico por jantar/almoço se solicitado
      if (/\b(?:jantar|janta|restaurante|comer)\b/.test(normalized)) {
        const dining = dayObj.activities.filter((a) =>
          /\b(?:jantar|restaurante|pizza|burger|gastronom|comer|noite|19:|20:|21:)\b/i.test(
            `${a.title} ${a.notes} ${a.timeRange}`
          )
        );
        if (dining.length > 0) {
          const desc = dining
            .map(
              (a) =>
                `${a.title}${a.timeRange ? ` (${a.timeRange})` : ''}${a.address ? ` em ${a.address}` : ''}`
            )
            .join('; ');
          return {
            reply: sanitizeReplyText(`No dia ${dayNum} (${dayObj.title}), a parada de jantar prevista é: ${desc}, Senhor Igor.`),
            intent: 'query_trip_dining',
          };
        }
      }

      const actsText = dayObj.activities
        .map(
          (a) =>
            `${a.timeRange ? `${a.timeRange} ` : ''}${a.title}${a.address ? ` (${a.address})` : ''}${a.estimatedCost ? ` — ${a.estimatedCost}` : ''}`
        )
        .join('; ');

      return {
        reply: sanitizeReplyText(
          `Roteiro do dia ${dayNum} (${dayObj.title}): ${actsText || 'sem atividades registradas'}, Senhor Igor.`
        ),
        intent: 'query_trip_day',
      };
    }

    if (/\b(?:pendente|pendencia|falta|faltando)\b/.test(normalized)) {
      const pending = activeTrip.days.flatMap((d) =>
        d.activities.filter((a) => !a.completed).map((a) => `Dia ${d.dayNumber}: ${a.title}`)
      );
      return {
        reply: sanitizeReplyText(
          pending.length > 0
            ? `Na viagem "${activeTrip.title}" há ${pending.length} atividade(s) pendente(s), começando por: ${pending.slice(0, 5).join('; ')}, Senhor Igor.`
            : `Todas as atividades da viagem "${activeTrip.title}" já estão concluídas, Senhor Igor.`
        ),
        intent: 'query_trip_pending',
      };
    }

    return {
      reply: sanitizeReplyText(
        `Roteiro ativo: ${activeTrip.title} (${activeTrip.dateRange}), com ${activeTrip.days.length} dia(s) planejado(s). Pergunte por um dia específico, como "roteiro do dia 1", Senhor Igor.`
      ),
      intent: 'query_trip_overview',
    };
  }

  // =========================================================================
  // 9. CONSULTA: FACULDADE + BUSCA EM PDFs ACADÊMICOS
  // =========================================================================
  if (
    /\b(?:faculdade|aula|prova|provas|entrega|disciplina|materia|academico|calendario academico|pdf|pdfs|feriado|recesso|tcc|aporofobia)\b/.test(
      normalized
    )
  ) {
    // Busca textual no PDF acadêmico
    if (
      /\b(?:busca|buscar|procura|procurar|pdf|pdfs|aporofobia|recesso|feriado)\b/.test(normalized) &&
      snapshot.officialCalendarPdf?.data &&
      adapter.extractPdfText
    ) {
      const pdfText = await adapter.extractPdfText(snapshot.officialCalendarPdf.data);
      const matches = searchPdfPassages(pdfText, cleaned);
      if (matches.length > 0) {
        return {
          reply: sanitizeReplyText(
            `Encontrei no documento "${snapshot.officialCalendarPdf.filename}", Senhor Igor: ${matches.join(' | ')}`
          ),
          intent: 'query_academic_pdf',
        };
      }
      return {
        reply: sanitizeReplyText(
          `Consultei o PDF "${snapshot.officialCalendarPdf.filename}", mas não localizei menção direta a esse termo, Senhor Igor.`
        ),
        intent: 'query_academic_pdf_empty',
      };
    }

    const openActs = snapshot.academicActivities
      .filter((a) => a.status !== 'Concluído' && a.status !== 'Entregue' && a.status !== 'Cancelado')
      .sort((a, b) => (a.dueDate || a.date || '9999').localeCompare(b.dueDate || b.date || '9999'));

    if (/\b(?:prova|provas)\b/.test(normalized)) {
      const exams = openActs.filter((a) => stripAccents(a.type) === 'prova');
      if (exams.length === 0) {
        return {
          reply: sanitizeReplyText('Não há nenhuma prova futura registrada na Faculdade, Senhor Igor.'),
          intent: 'query_academic_exams',
        };
      }
      const nextExam = exams[0];
      const examDate = nextExam.dueDate || nextExam.date;
      return {
        reply: sanitizeReplyText(
          `Sua próxima prova é "${nextExam.title}"${examDate ? ` em ${formatBrDate(examDate)}` : ''}${nextExam.time ? ` às ${nextExam.time}` : ''}, Senhor Igor.`
        ),
        intent: 'query_academic_exams',
      };
    }

    if (/\b(?:aula hoje|tem aula)\b/.test(normalized)) {
      const todayActs = openActs.filter((a) => (a.dueDate || a.date) === todayStr);
      if (todayActs.length > 0) {
        return {
          reply: sanitizeReplyText(
            `Hoje na Faculdade constam: ${todayActs.map((a) => `${a.title} (${a.type})`).join(', ')}, Senhor Igor.`
          ),
          intent: 'query_academic_today',
        };
      }
      return {
        reply: sanitizeReplyText(
          `Não há atividades ou aulas específicas agendadas para hoje na Faculdade (${snapshot.academicSubjects.length} disciplina(s) cadastrada(s)), Senhor Igor.`
        ),
        intent: 'query_academic_today',
      };
    }

    return {
      reply: sanitizeReplyText(
        `Na Faculdade constam ${snapshot.academicSubjects.length} disciplina(s) e ${openActs.length} atividade(s) em aberto${openActs.length > 0 ? `, sendo a próxima "${openActs[0].title}"` : ''}, Senhor Igor.`
      ),
      intent: 'query_academic_overview',
    };
  }

  // =========================================================================
  // 10. CONSULTA: FINANÇAS (SALDO, GASTOS, CATEGORIAS, VENCIMENTOS)
  // =========================================================================
  if (
    /\b(?:saldo|financas|financeiro|gastei|gastos|despesas|receitas|contas|fatura|vencimento|quanto tenho|orcamento)\b/.test(
      normalized
    )
  ) {
    const income = getIncomeForMonth(snapshot.finance.incomeConfig, currentMonth);
    const items = getExpensesForMonth(snapshot.finance.expenses, currentMonth, snapshot.finance.statuses);
    const sum = calculateMonthSummary(items, income);
    const totalGastoMes = Number((sum.totalIgorPago + sum.totalIgorPendente).toFixed(2));

    if (/\b(?:categoria|categorias)\b/.test(normalized)) {
      const byCat: Record<string, number> = {};
      for (const it of items) {
        const cat = it.categoria || 'Outros';
        byCat[cat] = Number(((byCat[cat] || 0) + it.valor).toFixed(2));
      }
      const ranked = Object.entries(byCat)
        .sort((a, b) => b[1] - a[1])
        .map(([c, v]) => `${c}: ${formatCurrency(v)}`);
      return {
        reply: sanitizeReplyText(
          ranked.length > 0
            ? `Gastos por categoria em ${currentMonth}, Senhor Igor: ${ranked.join(', ')}.`
            : `Ainda não há gastos registrados em ${currentMonth}, Senhor Igor.`
        ),
        intent: 'query_finance_categories',
      };
    }

    if (/\b(?:vencimento|vencimentos|vencer|pendente)\b/.test(normalized)) {
      const pending = items
        .filter((it) => !it.pago && it.responsavel === 'Igor')
        .sort((a, b) => (a.diaVencimento || 31) - (b.diaVencimento || 31));
      return {
        reply: sanitizeReplyText(
          pending.length > 0
            ? `Contas pendentes em ${currentMonth}: ${pending.map((p) => `${p.nome} (${formatCurrency(p.valor)}${p.diaVencimento ? `, dia ${p.diaVencimento}` : ''})`).join(', ')}, Senhor Igor.`
            : `Todas as suas contas de ${currentMonth} já estão quitadas, Senhor Igor.`
        ),
        intent: 'query_finance_pending',
      };
    }

    return {
      reply: sanitizeReplyText(
        `Resumo financeiro de ${currentMonth}, Senhor Igor: entradas de ${formatCurrency(sum.totalEntradas)}, gastos totais de ${formatCurrency(totalGastoMes)} (${formatCurrency(sum.totalIgorPago)} pagos e ${formatCurrency(sum.totalIgorPendente)} pendentes) e saldo previsto de ${formatCurrency(sum.saldoPrevisto)}.`
      ),
      intent: 'query_finance_summary',
      data: { summary: sum, totalGastoMes },
    };
  }

  // =========================================================================
  // 11. CONSULTA: AGENDA (HOJE, AMANHÃ, SEMANA)
  // =========================================================================
  if (/\b(?:agenda|compromisso|compromissos|evento|eventos)\b/.test(normalized)) {
    if (/\bamanha\b/.test(normalized)) {
      const evts = snapshot.calendarEvents.filter((e) => e.date === tomorrowStr);
      return {
        reply: sanitizeReplyText(
          evts.length > 0
            ? `Na agenda de amanhã (${formatBrDate(tomorrowStr)}), Senhor Igor: ${evts.map((e) => `${e.title}${e.startTime ? ` às ${e.startTime}` : ''}`).join(', ')}.`
            : `Sua agenda de amanhã (${formatBrDate(tomorrowStr)}) está livre, Senhor Igor.`
        ),
        intent: 'query_agenda_tomorrow',
      };
    }

    if (/\bsemana\b/.test(normalized)) {
      const weekEnd = addDays(todayStr, 7);
      const evts = snapshot.calendarEvents
        .filter((e) => e.date >= todayStr && e.date <= weekEnd)
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        reply: sanitizeReplyText(
          evts.length > 0
            ? `Compromissos dos próximos 7 dias, Senhor Igor: ${evts.map((e) => `${e.title} em ${formatBrDate(e.date)}${e.startTime ? ` às ${e.startTime}` : ''}`).join('; ')}.`
            : 'Nenhum compromisso agendado para os próximos 7 dias, Senhor Igor.'
        ),
        intent: 'query_agenda_week',
      };
    }

    const todayEvts = snapshot.calendarEvents.filter((e) => e.date === todayStr);
    return {
      reply: sanitizeReplyText(
        todayEvts.length > 0
          ? `Agenda de hoje (${formatBrDate(todayStr)}), Senhor Igor: ${todayEvts.map((e) => `${e.title}${e.startTime ? ` às ${e.startTime}` : ''}`).join(', ')}.`
          : `Sua agenda de hoje (${formatBrDate(todayStr)}) está livre de compromissos, Senhor Igor.`
      ),
      intent: 'query_agenda_today',
    };
  }

  // =========================================================================
  // 12. CONSULTA: LEMBRETES (ATRASADOS, POR LISTA OU GERAIS)
  // =========================================================================
  if (/\b(?:atrasado|atrasados|lembrete|lembretes|lista|pendencia|pendencias|tarefas)\b/.test(normalized)) {
    if (/\b(?:atrasado|atrasados)\b/.test(normalized)) {
      const overdue = snapshot.reminders.filter(
        (r) => !r.completed && Boolean(r.date && isDateOverdue(r.date, r.time))
      );
      return {
        reply: sanitizeReplyText(
          overdue.length > 0
            ? `Há ${overdue.length} lembrete(s) atrasado(s), Senhor Igor: ${overdue.map((r) => `${r.title} (${listNameById.get(r.listId) || 'Geral'})`).join(', ')}.`
            : 'Nenhum lembrete atrasado no momento. Tudo em ordem, Senhor Igor.'
        ),
        intent: 'query_reminders_overdue',
      };
    }

    // Consulta por lista específica ("mostra a lista compras de higiene")
    const listQueryMatch = cleaned.match(/\blista\s+(?:de\s+)?(.+)$/i);
    if (listQueryMatch) {
      const targetKey = stripAccents(listQueryMatch[1]);
      const matchedList = snapshot.reminderLists.find((l) => stripAccents(l.name) === targetKey);
      if (matchedList) {
        const items = snapshot.reminders.filter((r) => r.listId === matchedList.id && !r.completed);
        return {
          reply: sanitizeReplyText(
            items.length > 0
              ? `Na lista ${matchedList.name}, Senhor Igor: ${items.map((r) => `${r.title} (${formatWeeklyRecurrenceLabel(r.diasSemanaRecorrentes) || formatRecurrenceSummary(r.recurrence, r.recurrenceConfig)})`).join('; ')}.`
              : `A lista ${matchedList.name} está vazia no momento, Senhor Igor.`
          ),
          intent: 'query_reminders_by_list',
        };
      }
      return {
        reply: sanitizeReplyText(
          `Não existe nenhuma lista chamada "${listQueryMatch[1].trim()}" ainda, Senhor Igor.`
        ),
        intent: 'query_reminders_list_not_found',
      };
    }

    const openRems = snapshot.reminders.filter((r) => !r.completed);
    return {
      reply: sanitizeReplyText(
        openRems.length > 0
          ? `Você tem ${openRems.length} lembrete(s) em aberto, Senhor Igor: ${openRems.slice(0, 6).map((r) => `${r.title} (${listNameById.get(r.listId) || 'Geral'})`).join('; ')}.`
          : 'Nenhum lembrete pendente no momento, Senhor Igor.'
      ),
      intent: 'query_reminders_all',
    };
  }

  return {
    reply: formatFallbackGuidance(),
    intent: 'unknown',
  };
}
