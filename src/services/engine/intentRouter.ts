import Fuse from 'fuse.js';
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
import { formatCurrency } from '../../modules/finance/financeEngine';
import {
  formatBrDate,
  formatLocalDate,
  formatWeeklyRecurrenceLabel,
  getNextMonthlyOccurrenceDate,
  getNextWeeklyOccurrenceDate,
  isValidDateStr,
  isValidTimeStr,
} from '../../utils/dates';
import { buildFullMeridianContext } from './contextBuilder';
import { resolveListName, stripAccents } from './listResolver';
import {
  getStoredGroqApiKey,
  runGroqLlmCommand,
  type GroqLlmCommandOutput,
} from './groqLlmService';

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
};

function sanitizeReplyText(text: string): string {
  return String(text || '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}

function capitalizeFirst(text: string): string {
  const t = String(text || '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function findBestReminderMatch(
  reminders: Reminder[],
  query: string,
  onlyOpen = false
): Reminder | null {
  const qNorm = stripAccents(query);
  if (!qNorm) return null;
  const pool = onlyOpen ? reminders.filter((r) => !r.completed) : reminders;
  if (pool.length === 0) return null;

  const exact = pool.find((r) => stripAccents(r.title) === qNorm);
  if (exact) return exact;

  const indexed = pool.map((rem) => ({ rem, normTitle: stripAccents(rem.title) }));
  const fuse = new Fuse(indexed, {
    keys: ['normTitle'],
    threshold: 0.4,
    ignoreLocation: true,
    includeScore: true,
  });
  const found = fuse.search(qNorm);
  if (found.length > 0 && (found[0].score ?? 1) <= 0.4) {
    return found[0].item.rem;
  }
  return null;
}

const WEEKDAY_NAME_TO_NUM: Record<string, number> = {
  domingo: 0,
  segunda: 1,
  terca: 2,
  quarta: 3,
  quinta: 4,
  sexta: 5,
  sabado: 6,
};

function buildGroqSystemPrompt(todayStr: string, fullContextText: string): string {
  return `Você é Meridian, assistente pessoal do Senhor Igor (elegante, direta, culta e precisa).
Tolere erros de transcrição de voz (ex.: "Miridia"="Meridian", "lembret"="lembrete", "ou lembrete"="um lembrete", auto-correções no meio da frase).

${fullContextText}

REGRAS RÍGIDAS DE LEITURA, CRUZAMENTO E RESPOSTA:
1. Proibido dizer que não existe algo sem conferir TODAS as seções do contexto acima.
2. REGRA DE CRUZAMENTO DE CONTAS A PAGAR: Quando o Senhor Igor perguntar sobre "próxima conta a pagar", "o que vence amanhã", "contas pendentes" ou "o que tenho que pagar", verifique SIMULTANEAMENTE:
   - Todos os itens ativos na lista "Contas a Pagar" (e variações) na seção [LEMBRETES ATIVOS], considerando ATRASADOS, HOJE, AMANHÃ e futuros.
   - Todas as contas com status PENDENTE na seção [FINANÇAS DO MÊS].
   Cite exatamente o nome da conta, o valor (se houver) e a data/rótulo relativo (ex.: "amanhã, 10/12").
3. REGRA DE PDFs DA FACULDADE: Quando o Senhor Igor perguntar sobre calendário acadêmico, início/fim de semestre, férias, recesso, feriados, provas ou qualquer conteúdo de PDF, leia diretamente a seção [FACULDADE — EVENTOS E CONTEÚDO REAL DOS PDFs] e responda com as datas e fatos exatos extraídos do documento. Só diga que não encontrou se a informação realmente não constar no texto extraído.
4. REGRA DE VIAGEM: Responda sobre qualquer dia, passeio, restaurante, horário, custo ou pendência lendo diretamente [VIAGEM — ROTEIRO E PENDÊNCIAS].
5. ESCOPO FECHADO E VOZ LIMPA: Nunca invente dados que não estejam no contexto acima e nunca faça suposições externas. Trate o usuário como Senhor Igor e NÃO use asteriscos Markdown (**) crus na string "resposta" para que a síntese de voz leia de forma limpa.
6. EXTRAÇÃO DE AÇÕES:
   - Responda EXCLUSIVAMENTE com um objeto JSON válido, sem texto antes, sem texto depois e sem blocos de markdown.
   - "titulo" deve ser curto e limpo (SEM datas, horários, verbos de comando ou nome da lista). Se houver auto-correção na fala, use a última versão dita pelo usuário.
   - Extraia "valor" numérico quando citado, além de "recorrencia", "intervalo", "unidadeRecorrencia", "diaDoMes", "diasSemanaRecorrentes" e "recorrenteContinuo".
   - Nunca desvie silenciosamente uma lista pedida para outra; use "Geral" apenas se nenhuma lista for citada.

Formato JSON exato:
{
  "acao": "criar_lembrete | concluir_lembrete | excluir_lembrete | registrar_financa | criar_evento | consultar",
  "dados": {
    "titulo": "Nome curto e limpo do item, SEM datas, verbos de comando ou nome da lista",
    "lista": "Nome exato da lista solicitada (ou 'Geral' se não citada)",
    "valor": null,
    "dataInicio": "YYYY-MM-DD",
    "horario": null,
    "recorrencia": "nenhuma | diaria | semanal | quinzenal | mensal | anual | personalizada",
    "intervalo": null,
    "unidadeRecorrencia": "dias | semanas | meses | anos | null",
    "diaDoMes": null,
    "diasSemanaRecorrentes": [],
    "recorrenteContinuo": false,
    "tipoFinanca": "despesa | receita",
    "categoriaFinanca": "string",
    "parcelas": 1
  },
  "resposta": "Confirmação ou resposta completa, direta, natural, sem asteriscos **, tratando o usuário como Senhor Igor."
}

Exemplos:
Entrada: "Miridia adicione um lembrete para comprar shampoo e condicionador todo dia 1 na lista compra de higiene que se repita nos outros meses"
Saída: {"acao":"criar_lembrete","dados":{"titulo":"Shampoo e condicionador","lista":"Compras de Higiene","valor":null,"dataInicio":"2027-01-01","horario":null,"recorrencia":"mensal","intervalo":null,"unidadeRecorrencia":null,"diaDoMes":1,"diasSemanaRecorrentes":[],"recorrenteContinuo":true,"tipoFinanca":null,"categoriaFinanca":null,"parcelas":1},"resposta":"Adicionei Shampoo e condicionador na lista Compras de Higiene, com repetição mensal todo dia 1 a partir de 01/01/2027, Senhor Igor."}

Entrada: "crie um lembrete em contas a pagar com o título compra no título Wi-Fi da Vivo de R$ 100 todo dia 10 mensal"
Saída: {"acao":"criar_lembrete","dados":{"titulo":"Wi-Fi da Vivo","lista":"Contas a Pagar","valor":100,"dataInicio":"2026-12-10","horario":null,"recorrencia":"mensal","intervalo":null,"unidadeRecorrencia":null,"diaDoMes":10,"diasSemanaRecorrentes":[],"recorrenteContinuo":true,"tipoFinanca":null,"categoriaFinanca":null,"parcelas":1},"resposta":"Adicionei Wi-Fi da Vivo (R$ 100,00) na lista Contas a Pagar, com repetição mensal todo dia 10, Senhor Igor."}

Entrada: "gastei 45 reais no almoço"
Saída: {"acao":"registrar_financa","dados":{"titulo":"Almoço","lista":null,"valor":45,"dataInicio":"${todayStr}","horario":null,"recorrencia":"nenhuma","intervalo":null,"unidadeRecorrencia":null,"diaDoMes":null,"diasSemanaRecorrentes":[],"recorrenteContinuo":false,"tipoFinanca":"despesa","categoriaFinanca":"Alimentação","parcelas":1},"resposta":"Registrei a despesa Almoço de R$ 45,00 em Alimentação, Senhor Igor."}`;
}

/**
 * Motor ESTRITO Groq + Fuse.js + Contexto Completo (incluindo RAG de PDFs).
 * Regra Fail-Fast: sem regex, sem fallback silencioso.
 * Qualquer falha de chave, rede, HTTP ou JSON propaga erro explícito e bloqueia escritas no IndexedDB.
 */
export async function runMeridianGroqEngine(
  userMessage: string,
  options?: {
    apiKey?: string;
    now?: Date;
    adapter?: MeridianEngineAdapter;
    onProgress?: (statusText: string) => void;
    llmRunner?: (
      systemPrompt: string,
      userMsg: string,
      apiKey: string,
      onProgress?: (status: string) => void
    ) => Promise<GroqLlmCommandOutput>;
  }
): Promise<MeridianEngineResult> {
  const cleanMsg = String(userMessage || '').trim();
  if (!cleanMsg) {
    throw new Error('[ERRO GROQ]: Comando vazio.');
  }

  const now = options?.now || new Date();
  const adapter = options?.adapter || defaultEngineAdapter;
  const todayStr = formatLocalDate(now);
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const snapshot = await adapter.loadAllData();

  const effectiveKey = getStoredGroqApiKey(options?.apiKey || snapshot.userPreferences.groqApiKey);
  if (!effectiveKey && !options?.llmRunner) {
    throw new Error(
      'Configure sua chave gratuita da Groq (console.groq.com) em Configurações para ativar o motor de comandos, Senhor Igor.'
    );
  }

  const fullCtx = await buildFullMeridianContext(cleanMsg, now, {
    snapshot,
    ...(options?.adapter
      ? {
          pdfDocs: snapshot.officialCalendarPdf ? [snapshot.officialCalendarPdf] : [],
          persistExtractedText: async () => {},
        }
      : {}),
  });

  const runner = options?.llmRunner || runGroqLlmCommand;
  const systemPrompt = buildGroqSystemPrompt(todayStr, fullCtx.contextText);

  // Fail-Fast: qualquer erro aqui propaga imediatamente sem gravar nada no IndexedDB
  const plan = await runner(systemPrompt, cleanMsg, effectiveKey, options?.onProgress);
  const d = plan.dados || {};

  if (plan.acao === 'criar_lembrete') {
    const titulo = capitalizeFirst(String(d.titulo || '').trim());
    if (!titulo) {
      throw new Error('[ERRO GROQ]: O JSON retornado para criar_lembrete não contém um título válido.');
    }

    const existingNames = snapshot.reminderLists.map((l) => l.name);
    const resolvedName = resolveListName(String(d.lista || 'Geral'), existingNames);
    const matchedList = snapshot.reminderLists.find(
      (l) => stripAccents(l.name) === stripAccents(resolvedName)
    );

    let listId = matchedList?.id || null;
    let listName = matchedList?.name || resolvedName;
    let createdNewListId: string | null = null;

    if (!listId) {
      const created = await adapter.saveReminderList(listName, 'graphite');
      listId = created.id;
      listName = created.name;
      createdNewListId = created.id;
    }

    const recRaw = stripAccents(String(d.recorrencia || 'nenhuma'));
    const recorrencia:
      | 'nenhuma'
      | 'diaria'
      | 'semanal'
      | 'quinzenal'
      | 'mensal'
      | 'anual'
      | 'personalizada' =
      recRaw === 'mensal'
        ? 'mensal'
        : recRaw === 'quinzenal'
          ? 'quinzenal'
          : recRaw === 'semanal'
            ? 'semanal'
            : recRaw === 'diaria'
              ? 'diaria'
              : recRaw === 'anual'
                ? 'anual'
                : recRaw === 'personalizada'
                  ? 'personalizada'
                  : 'nenhuma';

    const rawInterval = Number(d.intervalo);
    const intervalNum =
      Number.isInteger(rawInterval) && rawInterval >= 1 && rawInterval <= 365
        ? rawInterval
        : recorrencia === 'quinzenal'
          ? 2
          : 1;

    const unitRaw = stripAccents(String(d.unidadeRecorrencia || ''));
    const customUnit: 'days' | 'weeks' | 'months' | 'years' =
      unitRaw === 'semanas' || unitRaw === 'semana'
        ? 'weeks'
        : unitRaw === 'meses' || unitRaw === 'mes'
          ? 'months'
          : unitRaw === 'anos' || unitRaw === 'ano'
            ? 'years'
            : 'days';

    const weekdayNums = Array.from(
      new Set(
        (Array.isArray(d.diasSemanaRecorrentes) ? d.diasSemanaRecorrentes : [])
          .map((w) => WEEKDAY_NAME_TO_NUM[stripAccents(String(w))])
          .filter((n): n is number => Number.isInteger(n))
      )
    );

    const rawDia = Number(d.diaDoMes);
    const diaDoMes =
      Number.isInteger(rawDia) && rawDia >= 1 && rawDia <= 31 ? rawDia : undefined;

    let finalDate = isValidDateStr(d.dataInicio) ? String(d.dataInicio) : '';
    if (recorrencia === 'mensal' && diaDoMes) {
      if (!finalDate || finalDate < todayStr) {
        finalDate = getNextMonthlyOccurrenceDate(diaDoMes, todayStr);
      }
    } else if (
      (recorrencia === 'semanal' || recorrencia === 'quinzenal' || (recorrencia === 'personalizada' && customUnit === 'weeks')) &&
      weekdayNums.length > 0
    ) {
      if (!finalDate || finalDate < todayStr) {
        finalDate = getNextWeeklyOccurrenceDate(weekdayNums, todayStr, false);
      }
    } else if (!finalDate) {
      finalDate = todayStr;
    }

    const horario = isValidTimeStr(d.horario) ? String(d.horario) : '';
    const valorNum =
      typeof d.valor === 'number' && Number.isFinite(d.valor) && d.valor > 0 ? d.valor : undefined;

    const ruleMap: Record<typeof recorrencia, RecurrenceRule> = {
      nenhuma: 'Nenhuma',
      diaria: 'Diária',
      semanal: 'Semanal',
      quinzenal: 'Quinzenal',
      mensal: 'Mensal',
      anual: 'Anual',
      personalizada: 'Personalizada',
    };

    const recurrenceConfig: RecurrenceConfig =
      recorrencia === 'mensal'
        ? { frequency: 'monthly', ...(diaDoMes ? { dayOfMonth: diaDoMes } : {}) }
        : recorrencia === 'quinzenal'
          ? { frequency: 'biweekly', interval: 2, weekdays: weekdayNums }
          : recorrencia === 'semanal'
            ? { frequency: 'weekly', interval: intervalNum, weekdays: weekdayNums }
            : recorrencia === 'personalizada'
              ? {
                  frequency: 'custom',
                  interval: intervalNum,
                  unit: customUnit,
                  ...(customUnit === 'weeks' && weekdayNums.length > 0 ? { weekdays: weekdayNums } : {}),
                  ...(customUnit === 'months' && diaDoMes ? { dayOfMonth: diaDoMes } : {}),
                }
              : recorrencia === 'diaria'
                ? { frequency: 'daily', interval: intervalNum }
                : recorrencia === 'anual'
                  ? { frequency: 'yearly', interval: intervalNum }
                  : { frequency: 'none' };

    const recorrenteContinuo =
      recorrencia !== 'nenhuma' && Boolean(d.recorrenteContinuo ?? true);

    const saved = await adapter.saveReminder({
      title: titulo,
      description: valorNum ? `Valor: ${formatCurrency(valorNum)}` : '',
      date: finalDate,
      time: horario,
      priority: 'Normal',
      listId,
      recurrence: ruleMap[recorrencia],
      recurrenceConfig,
      ...(diaDoMes ? { diaDoMes } : {}),
      ...(weekdayNums.length > 0 ? { diasSemanaRecorrentes: weekdayNums } : {}),
      ...(recorrenteContinuo ? { recorrenteContinuo: true } : {}),
      completed: false,
      completedAt: null,
    });

    const valorPart = valorNum ? ` (${formatCurrency(valorNum)})` : '';
    const dateBr = finalDate ? formatBrDate(finalDate) : '';
    const timePart = horario ? ` às ${horario}` : '';
    const defaultReply =
      recorrencia === 'mensal'
        ? `Adicionei "${titulo}"${valorPart} na lista ${listName}, com repetição mensal todo dia ${diaDoMes || Number(finalDate.split('-')[2]) || 1}${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`
        : recorrencia === 'semanal'
          ? `Adicionei "${titulo}"${valorPart} na lista ${listName}, com repetição semanal (${formatWeeklyRecurrenceLabel(weekdayNums) || 'toda semana'})${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`
          : `Adicionei "${titulo}"${valorPart} na lista ${listName}${dateBr ? ` para ${dateBr}` : ''}${timePart}, Senhor Igor.`;

    const reply = sanitizeReplyText(plan.resposta || defaultReply);
    return {
      reply,
      actionSummary: defaultReply,
      intent: 'criar_lembrete',
      data: { reminder: saved, lista: listName },
      undo: async () => {
        await adapter.deleteReminder(saved.id);
        if (createdNewListId) {
          await adapter.deleteReminderList(createdNewListId);
        }
      },
    };
  }

  if (plan.acao === 'concluir_lembrete') {
    const target = findBestReminderMatch(snapshot.reminders, String(d.titulo || ''), true);
    if (!target) {
      throw new Error(
        `[ERRO GROQ]: Nenhum lembrete em aberto encontrado para "${String(d.titulo || '')}".`
      );
    }
    const res = await adapter.toggleReminderCompleted(target);
    const nextPart = res.spawned?.date
      ? ` Próxima repetição agendada para ${formatBrDate(res.spawned.date)}.`
      : '';
    const summary = `Lembrete "${target.title}" marcado como concluído, Senhor Igor.${nextPart}`;
    return {
      reply: sanitizeReplyText(plan.resposta || summary),
      actionSummary: summary,
      intent: 'concluir_lembrete',
      undo: async () => {
        await adapter.saveReminder(target);
        if (res.spawned) await adapter.deleteReminder(res.spawned.id);
      },
    };
  }

  if (plan.acao === 'excluir_lembrete') {
    const target = findBestReminderMatch(snapshot.reminders, String(d.titulo || ''), false);
    if (!target) {
      throw new Error(
        `[ERRO GROQ]: Nenhum lembrete encontrado para exclusão com "${String(d.titulo || '')}".`
      );
    }
    await adapter.deleteReminder(target.id);
    const summary = `Lembrete "${target.title}" removido, Senhor Igor.`;
    return {
      reply: sanitizeReplyText(plan.resposta || summary),
      actionSummary: summary,
      intent: 'excluir_lembrete',
      undo: async () => {
        await adapter.saveReminder(target);
      },
    };
  }

  if (plan.acao === 'registrar_financa') {
    const valor = Number(d.valor);
    if (!Number.isFinite(valor) || valor <= 0) {
      throw new Error('[ERRO GROQ]: O JSON retornado para registrar_financa não contém um valor numérico válido.');
    }
    const prevFinance = structuredClone(snapshot.finance);
    const descricao = capitalizeFirst(String(d.titulo || d.categoriaFinanca || 'Lançamento').trim());
    const categoria = String(d.categoriaFinanca || 'Outros').trim();
    const tipoFin = d.tipoFinanca === 'receita' ? 'receita' : 'despesa';

    if (tipoFin === 'receita') {
      const tipoReceita: 'salario' | 'extra' = /sal[áa]rio/i.test(descricao) ? 'salario' : 'extra';
      const prevOverride = snapshot.finance.incomeConfig.overrides[currentMonth] || {};
      const prevVal =
        prevOverride[tipoReceita] ?? snapshot.finance.incomeConfig.defaults[tipoReceita] ?? 0;
      const nextVal = tipoReceita === 'salario' ? valor : Number((prevVal + valor).toFixed(2));
      await adapter.saveFinanceData({
        ...snapshot.finance,
        incomeConfig: {
          ...snapshot.finance.incomeConfig,
          overrides: {
            ...snapshot.finance.incomeConfig.overrides,
            [currentMonth]: { ...prevOverride, [tipoReceita]: nextVal },
          },
        },
      });
      const summary = `Registrei ${formatCurrency(valor)} como ${tipoReceita === 'salario' ? 'Salário' : 'Renda extra'} (${descricao}), Senhor Igor.`;
      return {
        reply: sanitizeReplyText(plan.resposta || summary),
        actionSummary: summary,
        intent: 'registrar_financa',
        undo: async () => {
          await adapter.saveFinanceData(prevFinance);
        },
      };
    }

    const parcelas = Math.max(1, Math.min(48, Math.trunc(Number(d.parcelas) || 1)));
    const tipoDespesa: 'fixo' | 'cartao' = parcelas > 1 ? 'cartao' : 'fixo';
    const valorParcela = Number((valor / parcelas).toFixed(2));
    const dateStr = isValidDateStr(d.dataInicio) ? String(d.dataInicio) : todayStr;
    const newExpense: FinanceExpense = {
      id: `exp-llm-${Date.now()}`,
      nome: descricao,
      categoria,
      valor: valorParcela,
      diaVencimento: Number(dateStr.split('-')[2]) || now.getDate(),
      responsavel: 'Igor',
      tipo: tipoDespesa,
      recorrente: false,
      parcelaInicial: 1,
      totalParcelas: parcelas,
      mesInicio: dateStr.slice(0, 7) || currentMonth,
      mesesExcluidos: [],
      mesFim: null,
    };
    await adapter.saveFinanceData({
      ...snapshot.finance,
      expenses: [...snapshot.finance.expenses, newExpense],
    });
    const summary =
      parcelas > 1
        ? `Registrei "${descricao}" em ${parcelas}x de ${formatCurrency(valorParcela)} em ${categoria}, Senhor Igor.`
        : `Registrei a despesa "${descricao}" de ${formatCurrency(valor)} em ${categoria}, Senhor Igor.`;
    return {
      reply: sanitizeReplyText(plan.resposta || summary),
      actionSummary: summary,
      intent: 'registrar_financa',
      undo: async () => {
        await adapter.saveFinanceData(prevFinance);
      },
    };
  }

  if (plan.acao === 'criar_evento') {
    const titulo = capitalizeFirst(String(d.titulo || '').trim());
    if (!titulo) {
      throw new Error('[ERRO GROQ]: O JSON retornado para criar_evento não contém título.');
    }
    const dateStr = isValidDateStr(d.dataInicio) ? String(d.dataInicio) : todayStr;
    const horaInicio = isValidTimeStr(d.horario) ? String(d.horario) : '';
    const saved = await adapter.saveCalendarEvent({
      title: titulo,
      description: '',
      date: dateStr,
      startTime: horaInicio,
      endTime: '',
      allDay: !horaInicio,
      location: '',
      category: 'Pessoal',
      notes: '',
    });
    const summary = `Compromisso "${saved.title}" agendado para ${formatBrDate(saved.date)}${horaInicio ? ` às ${horaInicio}` : ''}, Senhor Igor.`;
    return {
      reply: sanitizeReplyText(plan.resposta || summary),
      actionSummary: summary,
      intent: 'criar_evento',
      undo: async () => {
        await adapter.deleteCalendarEvent(saved.id);
      },
    };
  }

  if (plan.acao === 'consultar') {
    const reply = sanitizeReplyText(plan.resposta || '');
    if (!reply) {
      throw new Error('[ERRO GROQ]: O modelo retornou ação "consultar" sem texto de resposta.');
    }
    return {
      reply,
      intent: 'consultar',
    };
  }

  throw new Error(`[ERRO GROQ]: Ação não suportada retornada pelo modelo: "${String(plan.acao)}".`);
}
