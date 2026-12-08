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
import type {
  CalendarEvent,
  FinanceExpense,
  PriorityLevel,
  RecurrenceConfig,
  RecurrenceRule,
  Reminder,
} from '../database/types';
import {
  calculateMonthSummary,
  formatCurrency,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../modules/finance/financeEngine';
import {
  formatBrDate,
  formatWeeklyRecurrenceLabel,
  getNextMonthlyOccurrenceDate,
  getNextWeeklyOccurrenceDate,
  getTodayStr,
  isDateOverdue,
  isValidDateStr,
  isValidTimeStr,
} from '../utils/dates';
import { buildMeridianContext } from './meridianContextBuilder';

export function sanitizeGeminiApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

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

4. REGRAS OBRIGATÓRIAS DE EXTRAÇÃO SEMÂNTICA E ROTEAMENTO DE LEMBRETES (criar_lembrete)
- TÍTULO CIRÚRGICO (PROIBIDO SUJAR O TÍTULO COM DATAS OU RECORRÊNCIAS): O parâmetro titulo deve conter EXCLUSIVAMENTE o nome curto e capitalizado do objeto ou tarefa, removendo verbos de comando ("adicione", "coloca", "lembra de"), expressões de tempo ("todo dia 1", "dia 15", "toda segunda"), frequência ("a cada mês", "todo mês", "que fique sempre indo") e nome da lista.
  * Exemplo 1: "adicione desodorante todo dia 1 a cada mês, que fique sempre indo a cada mês na lista de compras de higiene" -> titulo: "Desodorante", lista: "Compras de Higiene", dataInicio: próximo dia 1 futuro em YYYY-MM-DD (ex.: se hoje é 2026-12-08 -> "2027-01-01"), recorrencia: "mensal", diaDoMes: 1, recorrenteContinuo: true.
  * Exemplo 2: "lembra de pagar a internet dia 15 todo mês em contas a pagar" -> titulo: "Pagar a internet", lista: "Contas a Pagar", dataInicio: próximo dia 15 futuro em YYYY-MM-DD (ex.: "2026-12-15"), recorrencia: "mensal", diaDoMes: 15, recorrenteContinuo: true.
  * Exemplo 3: "coloca lavar o cabelo toda segunda e quinta na lista higiene" -> titulo: "Lavar o cabelo", lista: "Higiene", recorrencia: "semanal", diasSemanaRecorrentes: ["segunda", "quinta"], recorrenteContinuo: true.
- OBEDIÊNCIA ESTRITA À LISTA: Preencha o parâmetro lista com o nome exato da lista/categoria solicitada pelo Senhor Igor (capitalizado, ex.: "Compras de Higiene", "Higiene", "Faculdade", "Contas a Pagar"). NUNCA desvie silenciosamente para outra lista. Se a lista ainda não existir entre as listas disponíveis, informe o nome exato mesmo assim para que seja criada automaticamente no IndexedDB. Use "Geral" APENAS se nenhuma lista for mencionada.
- RECORRÊNCIA E PRÓXIMA DATA VÁLIDA: Use a Data/hora atual do sistema abaixo para calcular dataInicio (YYYY-MM-DD) como a próxima ocorrência futura válida. Mapeie expressões como "a cada mês", "todo mês", "mensalmente", "que fique sempre indo a cada mês" obrigatoriamente para recorrencia: "mensal", preenchendo diaDoMes (1..31) e recorrenteContinuo: true.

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
      'Cria um novo lembrete estruturado na Meridian exatamente na lista solicitada (criando a lista automaticamente no IndexedDB se não existir), com suporte a recorrência diária, semanal, mensal (com diaDoMes) ou anual contínua.',
    parameters: {
      type: 'OBJECT',
      properties: {
        titulo: {
          type: 'STRING',
          description:
            'Nome curto, limpo e capitalizado do item ou tarefa, SEM datas, horários, preposições temporais ("todo dia", "a cada mês") ou nome da lista (ex.: "Desodorante", "Pagar a internet", "Lavar o cabelo").',
        },
        lista: {
          type: 'STRING',
          description:
            'Nome exato da lista/categoria solicitada pelo usuário (ex.: "Compras de Higiene", "Higiene", "Contas a Pagar", "Faculdade"). Use "Geral" apenas se nenhuma lista for citada.',
        },
        dataInicio: {
          type: 'STRING',
          description:
            'Próxima ocorrência válida no formato YYYY-MM-DD calculada a partir da data atual (ex.: se hoje é 2026-12-08 e pedido é "todo dia 1", usar "2027-01-01"; se "dia 15", usar "2026-12-15").',
        },
        horario: {
          type: 'STRING',
          description: 'Hora no formato HH:mm (preencher apenas se o usuário citar hora específica).',
        },
        recorrencia: {
          type: 'STRING',
          enum: ['nenhuma', 'diaria', 'semanal', 'mensal', 'anual'],
          description:
            'Frequência de repetição. Expressões como "a cada mês", "todo mês", "mensalmente", "que fique sempre indo a cada mês" devem ser mapeadas obrigatoriamente para "mensal".',
        },
        diaDoMes: {
          type: 'INTEGER',
          description: 'Dia do mês (1 a 31) quando recorrencia === "mensal" (ex.: 1 para todo dia 1).',
        },
        diasSemanaRecorrentes: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description:
            'Dias da semana quando recorrencia === "semanal" (ex.: ["segunda", "quinta"] ou ["quarta", "domingo"]).',
        },
        recorrenteContinuo: {
          type: 'BOOLEAN',
          description:
            'true sempre que houver recorrência contínua ("sempre", "todo mês", "toda semana", "a cada mês").',
        },
        prioridade: {
          type: 'STRING',
          enum: ['baixa', 'normal', 'alta'],
          description: 'Prioridade do lembrete (padrão: "normal").',
        },
        descricao: { type: 'STRING', description: 'Detalhes adicionais (opcional).' },
      },
      required: ['titulo', 'lista'],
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
    const today = getTodayStr();
    const normalizeText = (raw: string): string =>
      raw
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

    const parseWeekdayToken = (token: unknown): number | null => {
      if (typeof token === 'number' && Number.isInteger(token) && token >= 0 && token <= 6) {
        return token;
      }
      const s = normalizeText(String(token ?? ''));
      if (/^[0-6]$/.test(s)) return Number(s);
      if (s.startsWith('dom')) return 0;
      if (s.startsWith('seg')) return 1;
      if (s.startsWith('ter')) return 2;
      if (s.startsWith('qua')) return 3;
      if (s.startsWith('qui')) return 4;
      if (s.startsWith('sex')) return 5;
      if (s.startsWith('sab')) return 6;
      return null;
    };

    const requestedListRaw = String(args.lista || args.categoria || '').trim();
    const targetListName = requestedListRaw || 'Geral';
    const targetListKey = normalizeText(targetListName);

    let resolvedList = snapshot.reminderLists.find(
      (l) => normalizeText(l.name) === targetListKey
    );
    let createdNewList = false;

    if (!resolvedList) {
      resolvedList = await saveReminderList(targetListName, 'graphite');
      createdNewList = true;
    }

    const rawTitle = String(args.titulo || 'Lembrete')
      .replace(/[.\s]+$/, '')
      .trim();
    const cleanTitle = rawTitle
      ? rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1)
      : 'Lembrete';

    const rawDaysInput = Array.isArray(args.diasSemanaRecorrentes)
      ? args.diasSemanaRecorrentes
      : Array.isArray(args.diasSemana)
        ? args.diasSemana
        : [];
    const rawDays = Array.from(
      new Set(
        rawDaysInput
          .map(parseWeekdayToken)
          .filter((d): d is number => d !== null)
      )
    );

    const recKey = normalizeText(String(args.recorrencia || 'nenhuma'));
    let normalizedRec: 'nenhuma' | 'diaria' | 'semanal' | 'mensal' | 'anual' = 'nenhuma';
    if (recKey === 'mensal' || recKey === 'monthly') normalizedRec = 'mensal';
    else if (recKey === 'semanal' || recKey === 'weekly' || rawDays.length > 0) normalizedRec = 'semanal';
    else if (recKey === 'diaria' || recKey === 'diario' || recKey === 'daily') normalizedRec = 'diaria';
    else if (recKey === 'anual' || recKey === 'yearly') normalizedRec = 'anual';

    const rawDateArg =
      typeof args.dataInicio === 'string'
        ? args.dataInicio.trim()
        : typeof args.data === 'string'
          ? args.data.trim()
          : '';
    const validArgDate = isValidDateStr(rawDateArg) ? rawDateArg : '';

    const rawDiaDoMes = Number(args.diaDoMes);
    let diaDoMes: number | undefined =
      Number.isInteger(rawDiaDoMes) && rawDiaDoMes >= 1 && rawDiaDoMes <= 31
        ? rawDiaDoMes
        : undefined;

    if (normalizedRec === 'mensal' && !diaDoMes && validArgDate) {
      diaDoMes = Number(validArgDate.split('-')[2]) || undefined;
    }

    let computedDate = validArgDate;
    if (normalizedRec === 'mensal') {
      if (diaDoMes) {
        computedDate =
          validArgDate && validArgDate >= today
            ? validArgDate
            : getNextMonthlyOccurrenceDate(diaDoMes, today);
      } else if (!computedDate) {
        computedDate = today;
        diaDoMes = Number(today.split('-')[2]) || 1;
      }
    } else if (normalizedRec === 'semanal' && rawDays.length > 0) {
      computedDate =
        validArgDate && validArgDate >= today
          ? validArgDate
          : getNextWeeklyOccurrenceDate(rawDays, today, false);
    } else if ((normalizedRec === 'diaria' || normalizedRec === 'anual') && !computedDate) {
      computedDate = today;
    }

    const rawTime = String(args.horario || args.hora || '').trim();
    const timeStr = isValidTimeStr(rawTime) ? rawTime : '';

    const prioKey = normalizeText(String(args.prioridade || 'normal'));
    const priority: PriorityLevel =
      prioKey === 'alta' ? 'Alta' : prioKey === 'baixa' ? 'Baixa' : 'Normal';

    const recurrenceRuleMap: Record<typeof normalizedRec, RecurrenceRule> = {
      nenhuma: 'Nenhuma',
      diaria: 'Diária',
      semanal: 'Semanal',
      mensal: 'Mensal',
      anual: 'Anual',
    };

    const recurrenceConfig: RecurrenceConfig =
      normalizedRec === 'mensal'
        ? { frequency: 'monthly', ...(diaDoMes ? { dayOfMonth: diaDoMes } : {}) }
        : normalizedRec === 'semanal'
          ? { frequency: 'weekly', weekdays: rawDays }
          : normalizedRec === 'diaria'
            ? { frequency: 'daily' }
            : normalizedRec === 'anual'
              ? { frequency: 'yearly' }
              : { frequency: 'none' };

    const isContinuous =
      normalizedRec !== 'nenhuma' && Boolean(args.recorrenteContinuo ?? true);

    const newRem: Reminder = {
      id: `rem-ai-${nowTs}`,
      title: cleanTitle,
      description: String(args.descricao || '').trim(),
      date: computedDate,
      time: timeStr,
      priority,
      listId: resolvedList.id,
      recurrence: recurrenceRuleMap[normalizedRec],
      recurrenceConfig,
      ...(diaDoMes ? { diaDoMes } : {}),
      ...(rawDays.length > 0 ? { diasSemanaRecorrentes: rawDays } : {}),
      ...(isContinuous ? { recorrenteContinuo: true } : {}),
      completed: false,
      completedAt: null,
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    await saveReminder(newRem);

    const timePart = timeStr ? ` às ${timeStr}` : '';
    const dateBr = computedDate ? formatBrDate(computedDate) : '';
    let summary: string;

    if (normalizedRec === 'mensal') {
      summary = `Adicionei "${newRem.title}" na lista ${resolvedList.name}, com repetição mensal todo dia ${diaDoMes}${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`;
    } else if (normalizedRec === 'semanal') {
      const recLabel = formatWeeklyRecurrenceLabel(rawDays) || 'semanal';
      summary = `Adicionei "${newRem.title}" na lista ${resolvedList.name}, com repetição semanal (${recLabel})${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`;
    } else if (normalizedRec === 'diaria') {
      summary = `Adicionei "${newRem.title}" na lista ${resolvedList.name}, com repetição diária${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`;
    } else if (normalizedRec === 'anual') {
      summary = `Adicionei "${newRem.title}" na lista ${resolvedList.name}, com repetição anual${dateBr ? ` a partir de ${dateBr}` : ''}${timePart}, Senhor Igor.`;
    } else {
      summary = `Adicionei "${newRem.title}" na lista ${resolvedList.name}${dateBr ? ` para ${dateBr}` : ''}${timePart}, Senhor Igor.`;
    }

    return {
      summary,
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
      return { ok: true, message: 'Conexão ativa com Gemini 2.5 Flash' };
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
