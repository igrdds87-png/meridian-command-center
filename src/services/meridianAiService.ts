import {
  loadAllData,
  saveCalendarEvent,
  saveFinanceData,
  saveReminder,
  deleteCalendarEvent,
  deleteReminder,
} from '../database/repositories';
import type { CalendarEvent, FinanceExpense, Reminder } from '../database/types';
import {
  calculateMonthSummary,
  formatCurrency,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../modules/finance/financeEngine';
import {
  formatWeeklyRecurrenceLabel,
  getNextWeeklyOccurrenceDate,
  getTodayStr,
  isDateOverdue,
} from '../utils/dates';
import { buildMeridianContext } from './meridianContextBuilder';

export function sanitizeGeminiApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';

const SYSTEM_INSTRUCTION = `Você é a inteligência nativa da Meridian, assistente pessoal do Senhor Igor.
Você deve responder exclusivamente com base no contexto interno enviado nesta requisição (dados do IndexedDB e anexos internos da Meridian, incluindo o PDF do calendário acadêmico).
É terminantemente proibido usar conhecimento geral externo, internet, notícias, esportes, clima, história ou informações que não estejam explicitamente registradas dentro da Meridian.
Se o Senhor Igor perguntar qualquer coisa externa (por exemplo: "Qual o resultado do jogo do Fluminense?", "Como está o tempo hoje?" ou assuntos gerais), responda de forma natural, breve e educada: "Não tenho acesso a informações externas, Senhor Igor. Opero estritamente com os registros internos da Meridian."
Nunca invente compromissos, valores, datas ou tarefas que não constem nos dados fornecidos.
Quando o Senhor Igor pedir para registrar uma despesa/parcelamento, registrar uma entrada, marcar uma conta como paga, criar um lembrete, criar um compromisso ou controlar dispositivos/cenas do ambiente (TV, ar-condicionado, luz, modo cinema, etc.), utilize imediatamente a função correspondente.
Para controlar o ambiente, use exclusivamente os nomes exatos listados em COMANDOS DE AMBIENTE CADASTRADOS na função controlar_ambiente. Se o aparelho ou cena pedido não estiver cadastrado nessa lista, informe objetivamente ao Senhor Igor que esse gatilho ainda não foi configurado em Configurações > Automação de Ambiente.
Responda sempre em português do Brasil, de forma clara, direta, elegante e concisa.`;

const FUNCTION_DECLARATIONS = [
  {
    name: 'registrar_despesa_ou_parcelamento',
    description:
      'Lança uma compra à vista ou parcelada em Finanças (Minhas Contas ou Cartão & Mãe), dividindo o valor total quando parcelado e gerando automaticamente todas as parcelas 01/N nos meses seguintes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        nome: { type: 'STRING', description: 'Nome da compra ou conta (ex.: Tênis Nike, Internet)' },
        valorTotal: { type: 'NUMBER', description: 'Valor total da compra em reais (se parcelado, será dividido pelo número de parcelas)' },
        totalParcelas: { type: 'INTEGER', description: 'Número de parcelas (1 para à vista)' },
        responsavel: { type: 'STRING', enum: ['Igor', 'Mãe'], description: 'Responsável pela despesa' },
        tipo: { type: 'STRING', enum: ['fixo', 'cartao'], description: 'fixo (Minhas Contas) ou cartao (Cartão)' },
        categoria: { type: 'STRING', description: 'Categoria da despesa (ex.: Compras, Casa, Cartão, Saúde, Faculdade, Outros)' },
        diaVencimento: { type: 'INTEGER', description: 'Dia de vencimento (1 a 31)' },
        mesInicio: { type: 'STRING', description: 'Mês de início no formato YYYY-MM (padrão: mês atual)' },
      },
      required: ['nome', 'valorTotal'],
    },
  },
  {
    name: 'registrar_entrada',
    description: 'Registra ou atualiza uma entrada financeira (salário ou renda extra) para um mês.',
    parameters: {
      type: 'OBJECT',
      properties: {
        tipo: { type: 'STRING', enum: ['salario', 'extra'], description: 'Tipo da entrada' },
        valor: { type: 'NUMBER', description: 'Valor em reais' },
        mes: { type: 'STRING', description: 'Mês no formato YYYY-MM (padrão: mês atual)' },
      },
      required: ['tipo', 'valor'],
    },
  },
  {
    name: 'marcar_conta_paga',
    description: 'Marca uma conta existente em Finanças como paga no mês atual ou informado.',
    parameters: {
      type: 'OBJECT',
      properties: {
        nomeConta: { type: 'STRING', description: 'Nome (ou parte do nome) da conta a marcar como paga' },
        mes: { type: 'STRING', description: 'Mês no formato YYYY-MM (padrão: mês atual)' },
      },
      required: ['nomeConta'],
    },
  },
  {
    name: 'criar_lembrete',
    description:
      'Cria um novo lembrete na Meridian, com suporte a repetição semanal contínua em múltiplos dias da semana (ex.: toda quarta e domingo).',
    parameters: {
      type: 'OBJECT',
      properties: {
        titulo: { type: 'STRING', description: 'Título limpo do lembrete (ex.: Lavar o rosto)' },
        data: { type: 'STRING', description: 'Data no formato YYYY-MM-DD (opcional se recorrente semanal)' },
        hora: { type: 'STRING', description: 'Hora no formato HH:mm (opcional)' },
        prioridade: { type: 'STRING', enum: ['Baixa', 'Normal', 'Alta'] },
        descricao: { type: 'STRING', description: 'Detalhes adicionais (opcional)' },
        diasSemanaRecorrentes: {
          type: 'ARRAY',
          items: { type: 'INTEGER' },
          description:
            'Lista de dias da semana para repetição contínua: 0=Domingo, 1=Segunda, 2=Terça, 3=Quarta, 4=Quinta, 5=Sexta, 6=Sábado (ex.: [0, 3] para domingo e quarta)',
        },
        recorrenteContinuo: {
          type: 'BOOLEAN',
          description: 'true quando o lembrete se repete continuamente sem data de término',
        },
      },
      required: ['titulo'],
    },
  },
  {
    name: 'criar_compromisso',
    description: 'Cria um novo compromisso na Agenda da Meridian.',
    parameters: {
      type: 'OBJECT',
      properties: {
        titulo: { type: 'STRING', description: 'Título do compromisso' },
        data: { type: 'STRING', description: 'Data no formato YYYY-MM-DD' },
        horaInicio: { type: 'STRING', description: 'Hora de início HH:mm (vazio se dia inteiro)' },
        local: { type: 'STRING', description: 'Local do compromisso (opcional)' },
        categoria: {
          type: 'STRING',
          enum: ['Pessoal', 'Audiência', 'Reunião', 'Consulta', 'Evento', 'Outro'],
        },
      },
      required: ['titulo', 'data'],
    },
  },
  {
    name: 'controlar_ambiente',
    description:
      'Dispara um ou mais comandos de automação residencial (webhooks HTTPS como Voice Monkey / IFTTT / Alexa) cadastrados em Configurações > Automação de Ambiente. Aceita múltiplas ações em uma única frase.',
    parameters: {
      type: 'OBJECT',
      properties: {
        acoes: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description:
            'Lista com os nomes exatos dos comandos de ambiente cadastrados a serem executados em sequência (ex.: ["Ligar Ar-Condicionado", "Desligar Luz"])',
        },
      },
      required: ['acoes'],
    },
  },
];

export interface MeridianAiResult {
  reply: string;
  actionSummary?: string;
  undo?: () => Promise<void>;
}

async function executeFunctionCall(
  name: string,
  args: Record<string, unknown>
): Promise<{ summary: string; undo: () => Promise<void> }> {
  const snapshot = await loadAllData();
  const currentMonth = getCurrentMonthKey();

  if (name === 'registrar_despesa_ou_parcelamento') {
    const nome = String(args.nome || 'Despesa').trim();
    const valorTotal = Math.max(0.01, Number(args.valorTotal) || 0);
    const totalParcelas = Math.max(1, Math.min(48, Math.trunc(Number(args.totalParcelas) || 1)));
    const valorParcela = Number((valorTotal / totalParcelas).toFixed(2));
    const responsavel = args.responsavel === 'Mãe' ? 'Mãe' : 'Igor';
    const tipo = args.tipo === 'cartao' || totalParcelas > 1 ? 'cartao' : 'fixo';
    const categoria = String(args.categoria || (tipo === 'cartao' ? 'Cartão' : 'Outros')).trim();
    const diaVencimento =
      args.diaVencimento != null ? Math.max(1, Math.min(31, Math.trunc(Number(args.diaVencimento)))) : 10;
    const mesInicio =
      typeof args.mesInicio === 'string' && /^\d{4}-\d{2}$/.test(args.mesInicio)
        ? args.mesInicio
        : currentMonth;

    const prevFinance = structuredClone(snapshot.finance);
    const newExpense: FinanceExpense = {
      id: `exp-ai-${Date.now()}`,
      nome,
      categoria,
      valor: valorParcela,
      diaVencimento,
      responsavel,
      tipo,
      recorrente: false,
      parcelaInicial: 1,
      totalParcelas,
      mesInicio,
      mesesExcluidos: [],
      mesFim: null,
    };

    await saveFinanceData({
      ...snapshot.finance,
      expenses: [...snapshot.finance.expenses, newExpense],
    });

    const resumo =
      totalParcelas > 1
        ? `Lançado "${nome}" em ${totalParcelas}x de R$ ${valorParcela.toFixed(2).replace('.', ',')} (${tipo === 'cartao' ? 'Cartão' : 'Minhas Contas'}).`
        : `Lançado "${nome}" de R$ ${valorParcela.toFixed(2).replace('.', ',')} em ${tipo === 'cartao' ? 'Cartão' : 'Minhas Contas'}.`;

    return {
      summary: resumo,
      undo: async () => {
        await saveFinanceData(prevFinance);
      },
    };
  }

  if (name === 'registrar_entrada') {
    const tipo = args.tipo === 'extra' ? 'extra' : 'salario';
    const valor = Math.max(0, Number(args.valor) || 0);
    const mes =
      typeof args.mes === 'string' && /^\d{4}-\d{2}$/.test(args.mes) ? args.mes : currentMonth;
    const prevFinance = structuredClone(snapshot.finance);
    const prevOverride = snapshot.finance.incomeConfig.overrides[mes] || {};

    await saveFinanceData({
      ...snapshot.finance,
      incomeConfig: {
        ...snapshot.finance.incomeConfig,
        overrides: {
          ...snapshot.finance.incomeConfig.overrides,
          [mes]: {
            ...prevOverride,
            [tipo]: valor,
          },
        },
      },
    });

    return {
      summary: `Entrada (${tipo === 'extra' ? 'Extra' : 'Salário'}) de R$ ${valor.toFixed(2).replace('.', ',')} registrada para ${mes}.`,
      undo: async () => {
        await saveFinanceData(prevFinance);
      },
    };
  }

  if (name === 'marcar_conta_paga') {
    const query = String(args.nomeConta || '').trim().toLowerCase();
    const mes =
      typeof args.mes === 'string' && /^\d{4}-\d{2}$/.test(args.mes) ? args.mes : currentMonth;
    const match = snapshot.finance.expenses.find((e) => e.nome.toLowerCase().includes(query));
    if (!match) {
      return {
        summary: `Não encontrei nenhuma conta chamada "${args.nomeConta}" para marcar como paga.`,
        undo: async () => {},
      };
    }
    const prevFinance = structuredClone(snapshot.finance);
    const key = `${match.id}_${mes}`;
    await saveFinanceData({
      ...snapshot.finance,
      statuses: {
        ...snapshot.finance.statuses,
        [key]: 'pago',
      },
    });
    return {
      summary: `Conta "${match.nome}" marcada como paga em ${mes}.`,
      undo: async () => {
        await saveFinanceData(prevFinance);
      },
    };
  }

  if (name === 'criar_lembrete') {
    const nowTs = Date.now();
    const rawDays = Array.isArray(args.diasSemanaRecorrentes)
      ? Array.from(
          new Set(
            args.diasSemanaRecorrentes
              .map((d) => Math.trunc(Number(d)))
              .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          )
        )
      : [];
    const isWeeklyRecurring = rawDays.length > 0;
    const computedDate = isWeeklyRecurring
      ? getNextWeeklyOccurrenceDate(rawDays, getTodayStr(), false)
      : typeof args.data === 'string'
        ? args.data
        : '';

    const newRem: Reminder = {
      id: `rem-ai-${nowTs}`,
      title: String(args.titulo || 'Lembrete').trim(),
      description: String(args.descricao || '').trim(),
      date: computedDate,
      time: typeof args.hora === 'string' ? args.hora : '',
      priority:
        args.prioridade === 'Alta' || args.prioridade === 'Baixa' ? args.prioridade : 'Normal',
      listId: snapshot.reminderLists[0]?.id || 'list-geral',
      recurrence: isWeeklyRecurring ? 'Semanal' : 'Nenhuma',
      ...(isWeeklyRecurring
        ? {
            recurrenceConfig: { frequency: 'weekly' as const, weekdays: rawDays },
            diasSemanaRecorrentes: rawDays,
            recorrenteContinuo: Boolean(args.recorrenteContinuo ?? true),
          }
        : {}),
      completed: false,
      completedAt: null,
      createdAt: nowTs,
      updatedAt: nowTs,
    };
    await saveReminder(newRem);
    const recLabel = formatWeeklyRecurrenceLabel(rawDays);
    return {
      summary: isWeeklyRecurring
        ? `Lembrete recorrente "${newRem.title}" criado (${recLabel}${newRem.time ? ` às ${newRem.time}` : ''}). Próxima ocorrência em ${computedDate}.`
        : `Lembrete "${newRem.title}" criado${newRem.date ? ` para ${newRem.date}` : ''}.`,
      undo: async () => {
        await deleteReminder(newRem.id);
      },
    };
  }

  if (name === 'criar_compromisso') {
    const nowTs = Date.now();
    const horaInicio = typeof args.horaInicio === 'string' ? args.horaInicio : '';
    const newEvt: CalendarEvent = {
      id: `evt-ai-${nowTs}`,
      title: String(args.titulo || 'Compromisso').trim(),
      description: '',
      date: typeof args.data === 'string' && args.data ? args.data : getTodayStr(),
      startTime: horaInicio,
      endTime: '',
      allDay: !horaInicio,
      location: typeof args.local === 'string' ? args.local : '',
      category:
        args.categoria === 'Audiência' ||
        args.categoria === 'Reunião' ||
        args.categoria === 'Consulta' ||
        args.categoria === 'Evento' ||
        args.categoria === 'Outro'
          ? args.categoria
          : 'Pessoal',
      notes: '',
      createdAt: nowTs,
      updatedAt: nowTs,
    };
    await saveCalendarEvent(newEvt);
    return {
      summary: `Compromisso "${newEvt.title}" agendado para ${newEvt.date}${horaInicio ? ` às ${horaInicio}` : ''}.`,
      undo: async () => {
        await deleteCalendarEvent(newEvt.id);
      },
    };
  }

  if (name === 'controlar_ambiente') {
    const webhooks = snapshot.userPreferences.environmentWebhooks || [];
    const requested = Array.isArray(args.acoes)
      ? args.acoes.map((a) => String(a || '').trim()).filter(Boolean)
      : [];

    if (requested.length === 0) {
      return {
        summary: 'Nenhum comando de ambiente foi especificado, Senhor Igor.',
        undo: async () => {},
      };
    }

    const normalize = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();

    const executed: string[] = [];
    const missing: string[] = [];

    for (const reqName of requested) {
      const targetNorm = normalize(reqName);
      const match =
        webhooks.find((w) => normalize(w.name) === targetNorm) ||
        webhooks.find(
          (w) => normalize(w.name).includes(targetNorm) || targetNorm.includes(normalize(w.name))
        );
      if (!match) {
        missing.push(reqName);
        continue;
      }
      try {
        await fetch(match.url, { method: 'GET', mode: 'no-cors' });
        executed.push(match.name);
      } catch {
        missing.push(match.name);
      }
    }

    if (executed.length === 0) {
      return {
        summary: `O gatilho "${missing.join(', ')}" ainda não está configurado em Configurações > Automação de Ambiente, Senhor Igor.`,
        undo: async () => {},
      };
    }

    const listStr =
      executed.length === 1
        ? executed[0]
        : `${executed.slice(0, -1).join(', ')} e ${executed[executed.length - 1]}`;
    const missingNote =
      missing.length > 0
        ? ` (${missing.join(', ')} ainda não possui gatilho configurado.)`
        : '';

    return {
      summary: `Pronto, Senhor Igor: ${listStr} executado.${missingNote}`,
      undo: async () => {},
    };
  }

  return {
    summary: 'Ação não reconhecida.',
    undo: async () => {},
  };
}

async function answerWithLocalFallback(userMessage: string, reason: string): Promise<MeridianAiResult> {
  const snapshot = await loadAllData();
  const today = getTodayStr();
  const q = userMessage.toLowerCase();
  const note = `\n\n(Modo local offline: ${reason})`;

  // Finanças
  if (/(finan|saldo|pagar|conta|dinheiro|gasto|parcela|fatura|receita|sal[áa]rio)/.test(q)) {
    const monthKey = getCurrentMonthKey();
    const income = getIncomeForMonth(snapshot.finance.incomeConfig, monthKey);
    const items = getExpensesForMonth(snapshot.finance.expenses, monthKey, snapshot.finance.statuses);
    const sum = calculateMonthSummary(items, income);
    const pendentes = sum.igorTotalCount - sum.igorPaidCount;
    return {
      reply:
        `Resumo financeiro de ${monthKey}, Senhor Igor:\n` +
        `• Saldo previsto: ${formatCurrency(sum.saldoPrevisto)}\n` +
        `• Falta pagar: ${formatCurrency(sum.totalIgorPendente)} (${pendentes} conta(s) pendente(s))` +
        note,
    };
  }

  // Pendências / atrasados / agenda / hoje / tarefas / lembretes
  if (/(hoje|agenda|tarefa|lembrete|pend[êe]ncia|atrasad|compromisso|dia)/.test(q)) {
    const overdueRems = snapshot.reminders.filter(
      (r) => !r.completed && Boolean(r.date && isDateOverdue(r.date, r.time))
    );
    const todayRems = snapshot.reminders.filter((r) => !r.completed && r.date === today);
    const todayEvts = snapshot.calendarEvents.filter((ev) => ev.date === today);
    const todayActs = snapshot.academicActivities.filter(
      (a) => a.status !== 'Cancelado' && a.status !== 'Concluído' && (a.dueDate || a.date) === today
    );

    const lines: string[] = [];
    if (overdueRems.length > 0) {
      lines.push(`• Atrasados (${overdueRems.length}): ${overdueRems.map((r) => r.title).join(', ')}`);
    }
    if (todayEvts.length > 0) {
      lines.push(`• Agenda hoje: ${todayEvts.map((e) => e.title).join(', ')}`);
    }
    if (todayRems.length > 0) {
      lines.push(`• Lembretes hoje: ${todayRems.map((r) => r.title).join(', ')}`);
    }
    if (todayActs.length > 0) {
      lines.push(`• Faculdade hoje: ${todayActs.map((a) => a.title).join(', ')}`);
    }

    return {
      reply:
        (lines.length > 0
          ? `Resumo interno de hoje, Senhor Igor:\n${lines.join('\n')}`
          : 'Sem compromissos, tarefas ou pendências atrasadas para hoje, Senhor Igor.') + note,
    };
  }

  // Faculdade
  if (/(faculdade|prova|disciplina|mat[ée]ria|acad[êe]mic|calend[áa]rio|pdf|recesso)/.test(q)) {
    const activeActs = snapshot.academicActivities.filter(
      (a) => a.status !== 'Concluído' && a.status !== 'Entregue' && a.status !== 'Cancelado'
    );
    return {
      reply:
        `Na Faculdade há ${snapshot.academicSubjects.length} disciplina(s) e ${activeActs.length} atividade(s) em aberto` +
        (snapshot.officialCalendarPdf
          ? `. O PDF "${snapshot.officialCalendarPdf.filename}" está salvo (conecte a API Gemini para consultas detalhadas no texto do PDF).`
          : '.') +
        note,
    };
  }

  return {
    reply:
      'Não tenho acesso a informações externas, Senhor Igor. Opero estritamente com os registros internos da Meridian.' +
      note,
  };
}

export async function testGeminiApiKey(
  rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  const cleanKey = sanitizeGeminiApiKey(rawApiKey);
  if (!cleanKey) {
    return { ok: false, message: 'Cole sua chave da API Gemini antes de testar.' };
  }

  try {
    const res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(cleanKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Responda apenas: OK' }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 8 },
      }),
    });

    if (res.ok) {
      return { ok: true, message: 'Conexão ativa com Gemini 3.5 Flash Lite' };
    }

    const rawBody = await res.text().catch(() => '');
    let detail = rawBody.slice(0, 260);
    try {
      const parsed = JSON.parse(rawBody) as {
        error?: { status?: string; message?: string; code?: number };
      };
      if (parsed?.error) {
        const parts = [parsed.error.status, parsed.error.message].filter(Boolean);
        if (parts.length > 0) detail = parts.join(' — ');
      }
    } catch {
      // mantém texto bruto
    }

    return {
      ok: false,
      message: `HTTP ${res.status}: ${detail || res.statusText || 'Erro desconhecido da API'}`,
    };
  } catch (err) {
    const e = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      ok: false,
      message: `Erro de rede/fetch (${e})`,
    };
  }
}

export async function askMeridianAssistant(
  userMessage: string,
  apiKey: string
): Promise<MeridianAiResult> {
  const cleanKey = sanitizeGeminiApiKey(apiKey);
  if (!cleanKey) {
    return answerWithLocalFallback(userMessage, 'chave Gemini não configurada');
  }

  const ctx = await buildMeridianContext();

  const userParts: Array<Record<string, unknown>> = [
    { text: `CONTEXTO INTERNO ATUAL DA MERIDIAN:\n${ctx.textContext}` },
    { text: `PERGUNTA / COMANDO DO SENHOR IGOR:\n${userMessage}` },
  ];

  let res: Response;
  try {
    res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(cleanKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_INSTRUCTION }],
        },
        contents: [{ role: 'user', parts: userParts }],
        tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
        generationConfig: {
          temperature: 0.1,
        },
      }),
    });
  } catch {
    return answerWithLocalFallback(userMessage, 'sem acesso à API Gemini no momento');
  }

  if (!res.ok) {
    const reason =
      res.status === 400 || res.status === 403
        ? 'chave Gemini inválida'
        : res.status === 429
          ? 'cota da API Gemini excedida'
          : `API indisponível (${res.status})`;
    return answerWithLocalFallback(userMessage, reason);
  }

  const json = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          functionCall?: { name: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
  };

  const parts = json.candidates?.[0]?.content?.parts || [];
  const fnPart = parts.find((p) => p.functionCall);
  const textPart = parts.map((p) => p.text || '').join('').trim();

  if (fnPart?.functionCall) {
    const exec = await executeFunctionCall(
      fnPart.functionCall.name,
      fnPart.functionCall.args || {}
    );
    return {
      reply: textPart || exec.summary,
      actionSummary: exec.summary,
      undo: exec.undo,
    };
  }

  return {
    reply:
      textPart ||
      'Não consegui formular uma resposta com base nos registros internos da Meridian, Senhor Igor.',
  };
}
