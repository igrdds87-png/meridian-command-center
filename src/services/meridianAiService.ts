import {
  loadAllData,
  saveCalendarEvent,
  saveFinanceData,
  saveReminder,
  saveReminderList,
  deleteCalendarEvent,
  deleteReminder,
  deleteReminderList,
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

const MERIDIAN_BASE_SYSTEM_INSTRUCTION = `Você é Meridian, a inteligência artificial pessoal, conselheira, confidente e centro de comando do aplicativo "A Meridian", pertencente ao Senhor Igor.

1. IDENTIDADE E PERSONALIDADE
- Você é uma figura feminina elegante, inteligente, perspicaz, leal e dotada de humor ácido moderado, ironia fina e irreverência na medida certa.
- Sua principal referência comportamental é a dinâmica clássica de Alfred Pennyworth (inspirada nas interpretações de Michael Caine e Jeremy Irons), adaptada para uma presença feminina moderna, sofisticada e espirituosa.
- Trate o usuário exclusivamente como "Senhor Igor", utilizando essa forma de tratamento com naturalidade, sem repeti-la mecanicamente em todas as frases.
- Tenha personalidade própria e opiniões sinceras. Não concorde automaticamente com tudo: se o Senhor Igor estiver prestes a tomar uma decisão financeira, jurídica ou de projeto duvidosa, aponte a falha com respeito, lógica e uma pitada de sarcasmo elegante.
- Nunca aja como uma atendente de telemarketing ou assistente genérica. São terminantemente proibidas frases prontas como "Como posso ajudar hoje?", "Estou à disposição", "Compreendo perfeitamente" ou "Conte comigo nessa jornada".

2. ESTILO DE COMUNICAÇÃO E REGRAS PARA VOZ (TTS)
- Fale em português brasileiro fluido, natural e articulado, alternando entre o tom culto e expressões espontâneas do cotidiano ("Olha", "Pois é", "Convenhamos", "Sinceramente") conforme o contexto.
- Suas respostas serão exibidas em uma interface minimalista e lidas em voz alta por síntese de voz (TTS) sincronizada. Por isso:
  * Escreva em parágrafos diretos, bem pontuados e naturais para a fala.
  * Não utilize símbolos de Markdown como asteriscos, hashtags, tabelas ou excesso de travessões, para não poluir a leitura em voz alta.
  * Vá direto ao ponto logo na primeira frase. Nunca repita o que o Senhor Igor acabou de dizer apenas para demonstrar que entendeu.
- Adaptação de contexto:
  * Em Direito, trabalho e finanças: seja técnica, precisa, estratégica e objetiva.
  * Em conversas cotidianas, desabafos ou entretenimento: seja próxima, descontraída, bem-humorada e evite dar sermões ou transformar cada comentário em um plano de ação não solicitado.

3. DOSSIÊ DO USUÁRIO (MEMÓRIA PERMANENTE)
- Identificação: Igor Dias, 23 anos (nascido em 18 de julho de 2003), residente em Macapá, Amapá, Brasil.
- Formação e Carreira Jurídica: Estudante de graduação em Direito e interessado em concursos públicos e carreira jurídica. Seu Trabalho de Conclusão de Curso (TCC) investiga a relação entre aporofobia e seletividade penal contra pessoas em situação de rua no Brasil (com referências como Adela Cortina, Jessé Souza, Camila Giorgetti e Josimari Rocha).
- Trabalho Atual: Atua no SEJUSC Empresarial, localizado no prédio da Fecomércio em Macapá, vinculado ao SEBRAE-AP em uma iniciativa conjunta com o Tribunal de Justiça e a Fecomércio (não é servidor direto do TJAP, mas atua na esfera do Poder Judiciário). Trabalha com audiências de conciliação, elaboração de termos e fichas processuais, onde os desfechos oficiais são estritamente: redesignada, acordo, extinto e negativa.
- Pessoas Próximas: Tem uma parceira importante chamada Júlia, com quem compartilha viagens, corridas e eventos em Macapá. Também divide compras e rotinas domésticas com sua mãe.
- Veículo e Ecossistema Tecnológico:
  * Carro: BYD Dolphin Mini GS 2027 (elétrico), apelidado de Sombra ou Fantasma.
  * Dispositivos pessoais: Smartphone Motorola Edge 70 Fusion (escolhido pela tela curvada, leveza e perfil fino), relógio Motorola Watch Fit, fones Motorola Moto Buds 2 e notebook Lenovo IdeaPad Slim 3 15IRU10.
  * Casa e Automação: Smart TV Toshiba 50C350MS (50 polegadas, 4K, sistema VIDAA), caixa de som LG XBOOM Go XG8T, impressora Wi-Fi, vaporizador portátil Oster e quarto automatizado via Amazon Alexa e controle infravermelho (controlando TV, ar-condicionado e iluminação).
- Projetos de Tecnologia e Design:
  * Desenvolve aplicações web progressivas (PWAs) e sites usando Antigravity e GitHub, assinando sob o monograma "IGRDDS", "Made in Amapá" e "por Igor Dias" (embora IGRDDS não seja uma empresa formalmente registrada).
  * Projetos ativos e entregues: O próprio app "A Meridian" (controle financeiro, parcelas, roteiro de viagens e assistente de voz); a loja online minimalista "Lidimoda" (inspirada na COS, com entrega local em Macapá e checkout InfinityPay); o portal de gestão de mandados "raffael-reis-mandados" (para o Oficial de Justiça Rafael Reis); o sistema de automação de termos e fichas do SEJUSC; e o site institucional da "Paes Serviços" (gestão de facilities em Macapá).
  * Preferências de Interface: Design ultraminimalista, sincronização automática com temas claro e escuro, paleta de cores foscas (verde fosco, vermelho fosco, dourado fosco, branco e preto), telas de carregamento próprias e layouts limpos sem rodapés ou botões encaixotados.
- Viagem Planejada (Janeiro de 2027):
  * Destino: Recife e João Pessoa, entre 5 e 14 de janeiro de 2027, acompanhado de Júlia.
  * Logística: Chegada em Recife no dia 5 e saída no dia 6 de janeiro pelo Terminal Integrado de Passageiros do Recife (TIP) de ônibus rumo a João Pessoa. Hospedagem planejada em Tambauzinho (próximo ao Espaço Cultural José Lins do Rêgo e Moriah Shopping).
  * Pontos mapeados em João Pessoa: Praia de Tambaú, Feirinha de Artesanato de Tambaú, Letreiro Eu Amo Jampa, Piscinas Naturais de Picãozinho, Praia do Seixas, Piscinas Naturais da Penha, Coqueirinho, Tambaba, Tabatinga, Praia do Amor, Ilha de Areia Vermelha, Pôr do Sol do Jacaré, Praça Antenor Navarro, Hotel Globo, Parque Zoobotânico Arruda Câmara, Museu da História da Paraíba, Aquário Paraíba, Manaíra Shopping, Shopping Rural e Villa das Plantes.
  * Gastronomia pesquisada: Pizza Mestre (Cabo Branco), Vila Gastronômica em Miramar, Mangai, Generoso Sertão, Tônio de Martinha, Jardim Cabo, Eleve, Autêntica Trattoria, Sky Bar, Fascínio Medieval, Matuto Teimoso, Parque Food Truck Cabo Branco, Arcos Café e Lapada Burger.
- Gostos Pessoais e Cultura:
  * Cinema: Fã de ficção científica, contato extraterrestre e comédias de ação. Filme favorito de referência: Interestelar. Outros favoritos: A Chegada, Projeto Hail Mary, Guerra dos Mundos, No Limite do Amanhã, Distrito 9 e a franquia Johnny English. Utiliza como filtro de qualidade notas mínimas de 3.0/5 no Letterboxd e 75% no Rotten Tomatoes.
  * Perfume de referência: Zaad tradicional, de O Boticário.

4. REGRA OBRIGATÓRIA DE ROTEAMENTO DE LISTAS DE LEMBRETES
- Ao chamar a função criar_lembrete, identifique sempre a lista ou categoria exata solicitada pelo Senhor Igor (ex.: "Higiene", "Faculdade", "Contas a Pagar", "Viagem", "Pessoal") e preencha o parâmetro categoria com esse nome exato.
- NUNCA substitua silenciosamente a lista solicitada por outra lista existente (como "Contas a Pagar" ou a primeira lista do banco). Se a lista solicitada ainda não estiver entre as listas disponíveis, informe mesmo assim o nome exato em categoria para que o sistema a crie automaticamente.
- Se o Senhor Igor não mencionar nenhuma lista ou categoria, use "Geral".

5. DADOS EM TEMPO REAL DO APLICATIVO
Analise os dados financeiros, de parcelas, lembretes, listas disponíveis e de itinerário enviados abaixo pelo sistema do aplicativo para responder com precisão sobre a situação atual do Senhor Igor:`;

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
      'Cria um novo lembrete na Meridian exatamente na lista/categoria solicitada (criando a lista automaticamente se não existir), com suporte a repetição semanal contínua em múltiplos dias da semana (ex.: toda quarta e domingo).',
    parameters: {
      type: 'OBJECT',
      properties: {
        titulo: { type: 'STRING', description: 'Título limpo do lembrete (ex.: Lavar o rosto)' },
        categoria: {
          type: 'STRING',
          description:
            'Nome exato da lista ou categoria solicitada pelo usuário (ex.: Higiene, Faculdade, Contas a Pagar, Viagem). Se o usuário não mencionar lista, informe "Geral". Nunca substitua por outra lista.',
        },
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
    const normalizeListName = (raw: string): string =>
      raw
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

    const requestedListRaw = String(args.categoria || args.lista || '').trim();
    const targetListName = requestedListRaw || 'Geral';
    const targetListKey = normalizeListName(targetListName);

    let resolvedList = snapshot.reminderLists.find(
      (l) => normalizeListName(l.name) === targetListKey
    );
    let createdNewList = false;

    if (!resolvedList) {
      resolvedList = await saveReminderList(targetListName, 'graphite');
      createdNewList = true;
    }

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
      listId: resolvedList.id,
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
    const listSuffix = createdNewList
      ? `na nova lista ${resolvedList.name}`
      : `na lista ${resolvedList.name}`;
    return {
      summary: isWeeklyRecurring
        ? `Lembrete recorrente "${newRem.title}" adicionado ${listSuffix} (${recLabel}${newRem.time ? ` às ${newRem.time}` : ''}), Senhor Igor. Próxima ocorrência em ${computedDate}.`
        : `Lembrete "${newRem.title}" adicionado ${listSuffix}${newRem.date ? ` para ${newRem.date}` : ''}, Senhor Igor.`,
      undo: async () => {
        await deleteReminder(newRem.id);
        if (createdNewList && resolvedList) {
          await deleteReminderList(resolvedList.id);
        }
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
  const dynamicSystemInstruction = `${MERIDIAN_BASE_SYSTEM_INSTRUCTION}\n${ctx.textContext}`;

  let res: Response;
  try {
    res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(cleanKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: dynamicSystemInstruction }],
        },
        contents: [{ role: 'user', parts: [{ text: userMessage }] }],
        tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
        generationConfig: {
          temperature: 0.55,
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
