import type { CalendarEventCategory } from '../../database/types';
import { parseTemporalAndRecurrence } from './dateRecurrenceParser';
import { capitalizeFirst, stripAccents } from './normalizer';

export interface ParsedReminderData {
  titulo: string;
  lista: string;
  dataInicio: string; // YYYY-MM-DD
  horario?: string; // HH:mm
  recorrencia: 'nenhuma' | 'diaria' | 'semanal' | 'mensal' | 'anual';
  diaDoMes?: number;
  diasSemanaRecorrentes?: string[];
  recorrenteContinuo: boolean;
  prioridade: 'baixa' | 'normal' | 'alta';
}

const NUMEROS_DIA: Record<string, string> = {
  primeiro: '1', '1º': '1', um: '1', uma: '1', dois: '2', tres: '3', três: '3',
  quatro: '4', cinco: '5', seis: '6', sete: '7', oito: '8', nove: '9',
  dez: '10', onze: '11', doze: '12', treze: '13', quatorze: '14', catorze: '14',
  quinze: '15', dezesseis: '16', dezessete: '17', dezoito: '18', dezenove: '19',
  vinte: '20', 'vinte e um': '21', 'vinte e dois': '22', 'vinte e tres': '23',
  'vinte e três': '23', 'vinte e quatro': '24', 'vinte e cinco': '25',
  'vinte e seis': '26', 'vinte e sete': '27', 'vinte e oito': '28',
  'vinte e nove': '29', trinta: '30', 'trinta e um': '31',
};

function normalizarNumerosDeDia(texto: string): string {
  return texto.replace(
    /\b(dia\s+)(vinte\s+e\s+(?:um|dois|tr[eê]s|quatro|cinco|seis|sete|oito|nove)|trinta\s+e\s+um|primeiro|1º|um|uma|dois|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta)\b/gi,
    (_, prefixo, palavra) => {
      const chave = palavra.toLowerCase().replace(/\s+/g, ' ').trim();
      return `${prefixo}${NUMEROS_DIA[chave] || palavra}`;
    }
  );
}

function capitalizarLista(nome: string): string {
  const preposicoes = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em']);
  return nome
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((p, idx) => (idx > 0 && preposicoes.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function calcularProximoDiaDoMes(dia: number, referencia: Date = new Date()): string {
  const ano = referencia.getFullYear();
  const mes = referencia.getMonth();
  const hojeDia = referencia.getDate();

  let targetAno = ano;
  let targetMes = dia >= hojeDia ? mes : mes + 1;
  if (targetMes > 11) {
    targetMes = 0;
    targetAno += 1;
  }
  const ultimoDiaMes = new Date(targetAno, targetMes + 1, 0).getDate();
  const diaValido = Math.min(dia, ultimoDiaMes);
  return `${targetAno}-${String(targetMes + 1).padStart(2, '0')}-${String(diaValido).padStart(2, '0')}`;
}

export function extractReminderEntities(
  rawInput: string,
  existingLists: string[] = [],
  now: Date = new Date()
): ParsedReminderData {
  let working = rawInput
    .replace(/^(?:ei\s+)?meridian[\s,:-]*/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();

  working = normalizarNumerosDeDia(working);

  // 1. Extrair e REMOVER Lista/Categoria
  let lista = 'Geral';
  const listRegex =
    /(?:na|para\s+a|pra|em|da|dentro\s+da)\s+lista\s+(?:de\s+|da\s+|do\s+)?([a-zA-ZÀ-ÿ0-9\s]+?)(?=\s+(?:no\s+dia|todo\s+dia|dia\s+\d+|a\s+cada|para\s+se\s+repetir|repetir|todos\s+os|[àa]s\s+\d|hoje|amanh[ãa]|com\s+prioridade|coloca|adiciona|cria|bota)|$)/i;

  const listMatch = working.match(listRegex);
  if (listMatch && listMatch[1]) {
    const rawListName = listMatch[1].trim();
    const normalizedTarget = rawListName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const matchedExisting = existingLists.find(
      (l) => l.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === normalizedTarget
    );
    lista = matchedExisting || capitalizarLista(rawListName);
    working = working.replace(listMatch[0], ' ');
  } else {
    // Verifica se o usuário citou "em <NomeDeListaExistente>"
    for (const existing of existingLists) {
      const escaped = existing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const inlineExistingRegex = new RegExp(`(?:na|no|em|para|pra)\\s+${escaped}\\b`, 'i');
      if (inlineExistingRegex.test(working)) {
        lista = existing;
        working = working.replace(inlineExistingRegex, ' ');
        break;
      }
    }
  }

  // 2. Extrair e REMOVER Recorrência
  let recorrencia: ParsedReminderData['recorrencia'] = 'nenhuma';
  let recorrenteContinuo = false;
  let diasSemanaRecorrentes: string[] | undefined;

  const mensalPatterns = [
    /(?:para\s+(?:se\s+)?)?repetir\s+todos?\s+os?\s+m[eê]s(?:es)?/gi,
    /(?:que\s+fique\s+(?:sempre\s+)?)?(?:indo\s+)?a\s+cada\s+m[eê]s/gi,
    /(?:de|a)\s+cada\s+m[eê]s/gi,
    /todos?\s+os?\s+m[eê]s(?:es)?/gi,
    /todo\s+m[eê]s/gi,
    /mensal(?:mente)?/gi,
  ];

  for (const rx of mensalPatterns) {
    if (rx.test(working)) {
      recorrencia = 'mensal';
      recorrenteContinuo = true;
      working = working.replace(rx, ' ');
    }
  }

  const semanalRegex =
    /toda(?:s)?\s+(?:as\s+)?((?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?:s|-feira)?(?:\s*(?:,|e)\s*(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?:s|-feira)?)*)/gi;
  const semanalMatch = working.match(semanalRegex);
  if (semanalMatch) {
    recorrencia = 'semanal';
    recorrenteContinuo = true;
    const diasEncontrados = semanalMatch[0].match(
      /(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)/gi
    );
    if (diasEncontrados) {
      diasSemanaRecorrentes = Array.from(
        new Set(diasEncontrados.map((d) => d.toLowerCase().replace('ç', 'c').replace('á', 'a')))
      );
    }
    working = working.replace(semanalRegex, ' ');
  }

  if (/\btoda\s+semana\b|\bsemanal(?:mente)?\b/i.test(working)) {
    recorrencia = 'semanal';
    recorrenteContinuo = true;
    working = working.replace(/\btoda\s+semana\b|\bsemanal(?:mente)?\b/gi, ' ');
  }

  if (/\btodos?\s+os?\s+dias\b|\bdiariamente\b/i.test(working)) {
    recorrencia = 'diaria';
    recorrenteContinuo = true;
    working = working.replace(/\btodos?\s+os?\s+dias\b|\bdiariamente\b/gi, ' ');
  }

  // 3. Extrair e REMOVER Data e Horário
  let diaDoMes: number | undefined;
  let dataInicio = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const todoDiaNumRegex = /\btodo\s+dia\s+(\d{1,2})\b/i;
  const todoDiaNumMatch = working.match(todoDiaNumRegex);
  if (todoDiaNumMatch) {
    diaDoMes = Math.min(31, Math.max(1, parseInt(todoDiaNumMatch[1], 10)));
    dataInicio = calcularProximoDiaDoMes(diaDoMes, now);
    if (recorrencia === 'nenhuma') {
      recorrencia = 'mensal';
      recorrenteContinuo = true;
    }
    working = working.replace(todoDiaNumRegex, ' ');
  } else {
    const diaRegex = /\b(?:no\s+|pro\s+|para\s+o\s+|para\s+)?dia\s+(\d{1,2})\b/i;
    const diaMatch = working.match(diaRegex);
    if (diaMatch) {
      diaDoMes = Math.min(31, Math.max(1, parseInt(diaMatch[1], 10)));
      dataInicio = calcularProximoDiaDoMes(diaDoMes, now);
      working = working.replace(diaRegex, ' ');
    } else if (/\bamanh[ãa](?=\s|$|[,.!?])/i.test(working)) {
      const amanha = new Date(now);
      amanha.setDate(now.getDate() + 1);
      dataInicio = `${amanha.getFullYear()}-${String(amanha.getMonth() + 1).padStart(2, '0')}-${String(amanha.getDate()).padStart(2, '0')}`;
      working = working.replace(/\b(?:para\s+|pra\s+)?amanh[ãa](?=\s|$|[,.!?])/gi, ' ');
    } else if (/\bhoje\b/i.test(working)) {
      working = working.replace(/\b(?:para\s+|pra\s+)?hoje\b/gi, ' ');
    }
  }

  let horario: string | undefined;
  const horaRegex = /(?:^|\s)(?:[àa]s|as)\s*(\d{1,2})(?::(\d{2})|\s*h(?:oras?)?(\d{2})?)\b/i;
  const horaMatch = working.match(horaRegex);
  if (horaMatch) {
    const hh = String(Math.min(23, parseInt(horaMatch[1], 10))).padStart(2, '0');
    const mm = String(Math.min(59, parseInt(horaMatch[2] || horaMatch[3] || '0', 10))).padStart(2, '0');
    horario = `${hh}:${mm}`;
    working = working.replace(horaRegex, ' ');
  }

  // 4. Remover verbos de comando e repetições de fala no início e preposições soltas no final
  let previous = '';
  working = working.replace(/\s+/g, ' ').trim();

  while (working !== previous) {
    previous = working;
    working = working
      .replace(
        /^(?:por\s+favor|quero|preciso|pode|consegue|vai|coloca(?:r)?|adicion(?:a|ar)|cri(?:a|ar)|bot(?:a|ar)|lembr(?:a|ar)|anot(?:a|ar)|registr(?:a|ar)|inser(?:e|ir)|um\s+lembrete|uma\s+tarefa|lembrete|tarefa|para|pra|de|que|o|a|os|as)\b[\s,:-]*/i,
        ''
      )
      .replace(/[\s,:-]+(?:no|na|nos|nas|de|do|da|dos|das|para|pra|pro|em|com|e|que|fique|sempre|indo)$/i, '')
      .trim();
  }

  const tituloLimpo = working.replace(/\s+/g, ' ').trim();
  const titulo = tituloLimpo
    ? tituloLimpo.charAt(0).toUpperCase() + tituloLimpo.slice(1)
    : '';

  return {
    titulo,
    lista,
    dataInicio,
    horario,
    recorrencia,
    diaDoMes,
    diasSemanaRecorrentes,
    recorrenteContinuo,
    prioridade: 'normal',
  };
}

/* ==========================================================================
   EXTRAÇÃO DE ENTIDADES FINANCEIRAS E DE AGENDA (MANTIDAS INTACTAS)
   ========================================================================== */

export interface ExtractedFinance {
  kind: 'despesa' | 'receita';
  valor: number;
  descricao: string;
  categoria: string;
  totalParcelas: number;
  responsavel: 'Igor' | 'Mãe';
  tipoDespesa: 'fixo' | 'cartao';
  tipoReceita: 'salario' | 'extra';
  diaVencimento: number;
}

export interface ExtractedAgenda {
  titulo: string;
  data: string;
  horaInicio: string;
  local: string;
  categoria: CalendarEventCategory;
}

function cleanResidualConnectors(text: string): string {
  let out = text
    .replace(/[,;:.!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const edgeStopWords =
    /^(?:e|de|da|do|das|dos|no|na|nos|nas|em|para|pra|pro|com|um|uma|o|a|os|as|que|se|ao|aos|à|às)\b|\b(?:e|de|da|do|das|dos|no|na|nos|nas|em|para|pra|pro|com|que|se|ao|aos|à|às|sempre|indo|repetir)$/gi;

  let prev = '';
  while (out && out !== prev) {
    prev = out;
    out = out.replace(edgeStopWords, '').replace(/\s+/g, ' ').trim();
  }

  return out;
}

const FINANCE_CATEGORY_RULES: Array<{ categoria: string; pattern: RegExp }> = [
  {
    categoria: 'Alimentação',
    pattern:
      /\b(?:almoco|almoço|jantar|lanche|pizza|burger|hamburguer|mercado|supermercado|cafe|café|padaria|ifood|restaurante|comida|acai|açaí|sorvete|pastel|feira)\b/i,
  },
  {
    categoria: 'Transporte',
    pattern:
      /\b(?:uber|99|gasolina|combustivel|combustível|estacionamento|onibus|ônibus|passagem|pedagio|pedágio|taxi|táxi|recarga|carro|posto)\b/i,
  },
  {
    categoria: 'Faculdade',
    pattern:
      /\b(?:livro|xerox|faculdade|apostila|curso|mensalidade|material|caderno|impressao|impressão|caneta|concurso)\b/i,
  },
  {
    categoria: 'Saúde',
    pattern:
      /\b(?:farmacia|farmácia|remedio|remédio|consulta|exame|medico|médico|dentista|academia|plano\s+de\s+saude)\b/i,
  },
  {
    categoria: 'Casa',
    pattern:
      /\b(?:aluguel|energia|luz|agua|água|internet|condominio|condomínio|gas|gás|limpeza|casa)\b/i,
  },
  {
    categoria: 'Compras',
    pattern:
      /\b(?:tenis|tênis|roupa|camisa|calca|calça|perfume|shampoo|desodorante|shopping|sapato|fone|celular)\b/i,
  },
];

export function extractMoneyValue(text: string): { valor: number; matched: string } | null {
  const reaisCentavos = text.match(
    /\b(?:r\$\s*)?(\d+(?:[.,]\d+)?)\s*reais?\s+e\s+(\d{1,2})\s*centavos?\b/i
  );
  if (reaisCentavos) {
    const reais = Number(reaisCentavos[1].replace(/\./g, '').replace(',', '.'));
    const cents = Number(reaisCentavos[2]);
    if (Number.isFinite(reais) && Number.isFinite(cents)) {
      return { valor: Number((reais + cents / 100).toFixed(2)), matched: reaisCentavos[0] };
    }
  }

  const rsPattern = text.match(/r\$\s*(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i);
  if (rsPattern) {
    const rawNum = rsPattern[1].includes(',')
      ? rsPattern[1].replace(/\./g, '').replace(',', '.')
      : rsPattern[1];
    const v = Number(rawNum);
    if (Number.isFinite(v) && v > 0) {
      return { valor: Number(v.toFixed(2)), matched: rsPattern[0] };
    }
  }

  const reaisOnly = text.match(/\b(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*reais?\b/i);
  if (reaisOnly) {
    const rawNum = reaisOnly[1].includes(',')
      ? reaisOnly[1].replace(/\./g, '').replace(',', '.')
      : reaisOnly[1];
    const v = Number(rawNum);
    if (Number.isFinite(v) && v > 0) {
      return { valor: Number(v.toFixed(2)), matched: reaisOnly[0] };
    }
  }

  const decimalOnly = text.match(/\b(\d+,\d{1,2})\b/);
  if (decimalOnly) {
    const v = Number(decimalOnly[1].replace(',', '.'));
    if (Number.isFinite(v) && v > 0) {
      return { valor: Number(v.toFixed(2)), matched: decimalOnly[0] };
    }
  }

  return null;
}

export function extractFinanceEntities(
  cleanedText: string,
  now: Date = new Date()
): ExtractedFinance | null {
  const money = extractMoneyValue(cleanedText);
  if (!money || money.valor <= 0) return null;

  const norm = stripAccents(cleanedText);
  const isIncome = /\b(?:recebi|ganhei|entrou|salario|bolsa|renda\s+extra|freela|receita|deposito)\b/.test(
    norm
  );
  const kind: 'despesa' | 'receita' = isIncome ? 'receita' : 'despesa';
  const tipoReceita: 'salario' | 'extra' = /\bsalario\b/.test(norm) ? 'salario' : 'extra';

  let totalParcelas = 1;
  let working = cleanedText.replace(money.matched, ' ');
  const parcMatch = working.match(/\b(?:parcelado\s+)?(?:em\s+)?(\d{1,2})\s*(?:x|vezes|parcelas?)\b/i);
  if (parcMatch) {
    totalParcelas = Math.max(1, Math.min(48, Number(parcMatch[1]) || 1));
    working = working.replace(parcMatch[0], ' ');
  }

  const responsavel: 'Igor' | 'Mãe' = /\b(?:mae|mãe)\b/i.test(working) ? 'Mãe' : 'Igor';
  const isCartao = totalParcelas > 1 || /\bcart[ãa]o\b/i.test(working);
  const tipoDespesa: 'fixo' | 'cartao' = isCartao ? 'cartao' : 'fixo';

  let categoria = isCartao ? 'Cartão' : 'Outros';
  for (const rule of FINANCE_CATEGORY_RULES) {
    if (rule.pattern.test(cleanedText)) {
      categoria = rule.categoria;
      break;
    }
  }

  const temporal = parseTemporalAndRecurrence(working, now);
  let desc = temporal.remainderText
    .replace(
      /^(?:gastei|paguei|comprei|recebi|ganhei|entrou|lancar|lança|lançar|registrar|registra|adicionar|adiciona)\b/gi,
      ' '
    )
    .replace(/\b(?:uma\s+despesa|despesa|gasto|receita|entrada|no\s+cart[ãa]o|cart[ãa]o|de\s+valor|valor)\b/gi, ' ');

  desc = cleanResidualConnectors(desc);
  const descricao = capitalizeFirst(
    desc || (kind === 'receita' ? (tipoReceita === 'salario' ? 'Salário' : 'Renda extra') : categoria)
  );

  return {
    kind,
    valor: money.valor,
    descricao,
    categoria,
    totalParcelas,
    responsavel,
    tipoDespesa,
    tipoReceita,
    diaVencimento: temporal.diaDoMes || now.getDate(),
  };
}

export function extractAgendaEntities(
  cleanedText: string,
  now: Date = new Date()
): ExtractedAgenda {
  const norm = stripAccents(cleanedText);
  let working = cleanedText;
  let local = '';

  const localMatch = working.match(/\b(?:no\s+local|local|em)\s+([A-ZÀ-Ú][^,\.]+)$/i);
  if (localMatch && !/\b(?:hoje|amanh[ãa]|semana|m[êe]s)\b/i.test(localMatch[1])) {
    local = localMatch[1].trim();
    working = working.replace(localMatch[0], ' ').trim();
  }

  const temporal = parseTemporalAndRecurrence(working, now);
  let titleCandidate = temporal.remainderText
    .replace(
      /^(?:agendar|agenda|agende|marcar|marca|marque|criar|cria|adicionar|adiciona)\s+(?:um\s+|uma\s+|o\s+|a\s+)?(?:compromisso|evento)?\s*/i,
      ''
    )
    .replace(/\bna\s+agenda\b/gi, ' ');

  titleCandidate = cleanResidualConnectors(titleCandidate);
  const titulo = capitalizeFirst(titleCandidate || 'Compromisso');

  let categoria: CalendarEventCategory = 'Pessoal';
  if (/\baudiencia\b/.test(norm)) categoria = 'Audiência';
  else if (/\breuniao\b/.test(norm)) categoria = 'Reunião';
  else if (/\bconsulta\b/.test(norm)) categoria = 'Consulta';
  else if (/\bevento\b/.test(norm)) categoria = 'Evento';

  const fallbackDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  return {
    titulo,
    data: temporal.dataInicio || fallbackDate,
    horaInicio: temporal.horario,
    local,
    categoria,
  };
}
