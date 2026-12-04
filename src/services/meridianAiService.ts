import {
  loadAllData,
  saveCalendarEvent,
  saveFinanceData,
  saveReminder,
  deleteCalendarEvent,
  deleteReminder,
} from '../database/repositories';
import type { CalendarEvent, FinanceExpense, Reminder } from '../database/types';
import { getCurrentMonthKey } from '../modules/finance/financeEngine';
import { getTodayStr } from '../utils/dates';
import { buildMeridianContext } from './meridianContextBuilder';

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

const SYSTEM_INSTRUCTION = `Você é a inteligência nativa da Meridian, assistente pessoal do Senhor Igor.
Você deve responder exclusivamente com base no contexto interno enviado nesta requisição (dados do IndexedDB e anexos internos da Meridian, incluindo o PDF do calendário acadêmico).
É terminantemente proibido usar conhecimento geral externo, internet, notícias, esportes, clima, história ou informações que não estejam explicitamente registradas dentro da Meridian.
Se o Senhor Igor perguntar qualquer coisa externa (por exemplo: "Qual o resultado do jogo do Fluminense?", "Como está o tempo hoje?" ou assuntos gerais), responda de forma natural, breve e educada: "Não tenho acesso a informações externas, Senhor Igor. Opero estritamente com os registros internos da Meridian."
Nunca invente compromissos, valores, datas ou tarefas que não constem nos dados fornecidos.
Quando o Senhor Igor pedir para registrar uma despesa/parcelamento, registrar uma entrada, marcar uma conta como paga, criar um lembrete ou criar um compromisso, utilize imediatamente a função correspondente.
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
    description: 'Cria um novo lembrete na Meridian.',
    parameters: {
      type: 'OBJECT',
      properties: {
        titulo: { type: 'STRING', description: 'Título do lembrete' },
        data: { type: 'STRING', description: 'Data no formato YYYY-MM-DD (opcional)' },
        hora: { type: 'STRING', description: 'Hora no formato HH:mm (opcional)' },
        prioridade: { type: 'STRING', enum: ['Baixa', 'Normal', 'Alta'] },
        descricao: { type: 'STRING', description: 'Detalhes adicionais (opcional)' },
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
    const newRem: Reminder = {
      id: `rem-ai-${nowTs}`,
      title: String(args.titulo || 'Lembrete').trim(),
      description: String(args.descricao || '').trim(),
      date: typeof args.data === 'string' ? args.data : '',
      time: typeof args.hora === 'string' ? args.hora : '',
      priority:
        args.prioridade === 'Alta' || args.prioridade === 'Baixa' ? args.prioridade : 'Normal',
      listId: snapshot.reminderLists[0]?.id || 'list-geral',
      recurrence: 'Nenhuma',
      completed: false,
      completedAt: null,
      createdAt: nowTs,
      updatedAt: nowTs,
    };
    await saveReminder(newRem);
    return {
      summary: `Lembrete "${newRem.title}" criado${newRem.date ? ` para ${newRem.date}` : ''}.`,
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

  return {
    summary: 'Ação não reconhecida.',
    undo: async () => {},
  };
}

export async function askMeridianAssistant(
  userMessage: string,
  apiKey: string
): Promise<MeridianAiResult> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Configure sua chave gratuita da API Gemini em Configurações > Inteligência Meridian.');
  }

  const ctx = await buildMeridianContext();

  const userParts: Array<Record<string, unknown>> = [
    { text: `CONTEXTO INTERNO ATUAL DA MERIDIAN:\n${ctx.textContext}` },
  ];
  if (ctx.pdfInlineData) {
    userParts.push({
      inlineData: {
        mimeType: ctx.pdfInlineData.mimeType,
        data: ctx.pdfInlineData.data,
      },
    });
  }
  userParts.push({ text: `PERGUNTA / COMANDO DO SENHOR IGOR:\n${userMessage}` });

  const res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(cleanKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      res.status === 400 || res.status === 403
        ? 'Chave da API Gemini inválida ou sem permissão. Verifique em Configurações.'
        : `Erro ao consultar a Inteligência Meridian (${res.status}): ${errText.slice(0, 120)}`
    );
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
