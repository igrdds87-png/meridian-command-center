import type { CalendarEventCategory, PriorityLevel, ReminderList } from '../../database/types';
import { parseTemporalAndRecurrence, type ParsedTemporal } from './dateRecurrenceParser';
import { capitalizeFirst, stripAccents, titleCaseListName } from './normalizer';

export interface ExtractedReminder {
  titulo: string;
  lista: string;
  existingListId: string | null;
  shouldCreateList: boolean;
  prioridade: PriorityLevel;
  temporal: ParsedTemporal;
}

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

  // Remove conectores e preposições soltas no início ou fim
  const edgeStopWords =
    /^(?:e|de|da|do|das|dos|no|na|nos|nas|em|para|pra|pro|com|um|uma|o|a|os|as|que|se|ao|aos|à|às)\b|\b(?:e|de|da|do|das|dos|no|na|nos|nas|em|para|pra|pro|com|que|se|ao|aos|à|às|sempre|indo|repetir)$/gi;

  let prev = '';
  while (out && out !== prev) {
    prev = out;
    out = out.replace(edgeStopWords, '').replace(/\s+/g, ' ').trim();
  }

  return out;
}

export function extractReminderEntities(
  cleanedText: string,
  existingLists: ReminderList[],
  now: Date = new Date()
): ExtractedReminder {
  let working = cleanedText;
  let requestedListRaw = '';

  // 1. Extrai destino explícito de lista/categoria
  const explicitListPatterns: RegExp[] = [
    /\b(?:na|para\s+a|pra|em|da|no)\s+lista\s+(?:de\s+|da\s+|do\s+)?([^\.,;!?]+?)(?=\s+(?:todo|toda|todos|todas|no\s+dia|dia\s+\d|a\s+cada|de\s+cada|para\s+se\s+repetir|que\s+fique|amanh[ãa]|hoje|[àa]s\s+\d|\d{1,2}:\d{2}|prioridade)|$)/i,
    /\b(?:na\s+|em\s+)?categoria\s+(?:de\s+)?([^\.,;!?]+?)(?=\s+(?:todo|toda|todos|todas|no\s+dia|dia\s+\d|a\s+cada|de\s+cada|para\s+se\s+repetir|que\s+fique|amanh[ãa]|hoje|[àa]s\s+\d|\d{1,2}:\d{2}|prioridade)|$)/i,
  ];

  for (const pat of explicitListPatterns) {
    const m = working.match(pat);
    if (m && m[1]?.trim()) {
      requestedListRaw = m[1].trim();
      working = working.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
      break;
    }
  }

  // Fallback seguro: "em <Nome de lista conhecida>" no final da frase (ex.: "em contas a pagar")
  if (!requestedListRaw) {
    const knownListNames = existingLists
      .map((l) => l.name)
      .sort((a, b) => b.length - a.length);
    for (const listName of knownListNames) {
      const escaped = listName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const normWorking = stripAccents(working);
      const normName = stripAccents(listName);
      const emIdx = normWorking.lastIndexOf(` em ${normName}`);
      if (emIdx >= 0 && emIdx + ` em ${normName}`.length === normWorking.length) {
        requestedListRaw = listName;
        working = working.replace(new RegExp(`\\bem\\s+${escaped}$`, 'i'), ' ').trim();
        break;
      }
    }
  }

  // 2. Prioridade explícita
  let prioridade: PriorityLevel = 'Normal';
  if (/\b(?:prioridade\s+alta|urgente|muito\s+importante)\b/i.test(working)) {
    prioridade = 'Alta';
    working = working.replace(/\b(?:com\s+)?(?:prioridade\s+alta|urgente|muito\s+importante)\b/gi, ' ');
  } else if (/\b(?:prioridade\s+baixa|sem\s+pressa)\b/i.test(working)) {
    prioridade = 'Baixa';
    working = working.replace(/\b(?:com\s+)?(?:prioridade\s+baixa|sem\s+pressa)\b/gi, ' ');
  }

  // 3. Parse temporal e de recorrência (já devolve o texto sem datas/recorrências)
  const temporal = parseTemporalAndRecurrence(working, now);
  let titleCandidate = temporal.remainderText;

  // 4. Limpeza cirúrgica dos verbos de comando no início do título
  const commandLeadPatterns: RegExp[] = [
    /^(?:me\s+)?(?:lembrar|lembra|lembre)(?:\s+de)?\s+/i,
    /^(?:adicionar|adiciona|adicione|acrescentar|acrescenta)\s+/i,
    /^(?:criar|cria|crie|cadastrar|cadastra)\s+(?:um\s+|o\s+)?(?:novo\s+)?(?:lembrete|tarefa|item)(?:\s+(?:de|para|pra))?\s+/i,
    /^(?:criar|cria|crie)\s+/i,
    /^(?:colocar|coloca|coloque|botar|bota|bote|anotar|anota|anote|salvar|salva|registrar|registra)\s+/i,
    /^(?:um\s+|novo\s+)?(?:lembrete|tarefa)(?:\s+(?:de|para|pra))?\s+/i,
  ];

  let changed = true;
  while (changed) {
    changed = false;
    for (const pat of commandLeadPatterns) {
      const next = titleCandidate.replace(pat, '').trim();
      if (next !== titleCandidate) {
        titleCandidate = next;
        changed = true;
      }
    }
  }

  titleCandidate = cleanResidualConnectors(titleCandidate);
  const titulo = capitalizeFirst(titleCandidate || 'Lembrete');

  // 5. Resolução estrita da lista no IndexedDB (sem desvio silencioso)
  const desiredListClean = requestedListRaw
    ? titleCaseListName(cleanResidualConnectors(requestedListRaw))
    : 'Geral';
  const desiredKey = stripAccents(desiredListClean);

  const matchedExisting = existingLists.find((l) => stripAccents(l.name) === desiredKey);
  if (matchedExisting) {
    return {
      titulo,
      lista: matchedExisting.name,
      existingListId: matchedExisting.id,
      shouldCreateList: false,
      prioridade,
      temporal,
    };
  }

  return {
    titulo,
    lista: desiredListClean || 'Geral',
    existingListId: null,
    shouldCreateList: true,
    prioridade,
    temporal,
  };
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
  // 1. "48 reais e 50 centavos"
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

  // 2. "R$ 45,90" ou "R$ 1.200,50"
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

  // 3. "1200 reais", "35,50 reais"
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

  // 4. Número decimal solto tipo "48,50"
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

  // Parcelas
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

  // Categoria inferida
  let categoria = isCartao ? 'Cartão' : 'Outros';
  for (const rule of FINANCE_CATEGORY_RULES) {
    if (rule.pattern.test(cleanedText)) {
      categoria = rule.categoria;
      break;
    }
  }

  // Limpa verbos e expressões de data para obter descrição limpa
  const temporal = parseTemporalAndRecurrence(working, now);
  let desc = temporal.remainderText
    .replace(
      /^(?:gastei|paguei|comprei|recebi|ganhei|entrou|lancar|lança|lançar|registrar|registra|adicionar|adiciona)\b/gi,
      ' '
    )
    .replace(/\b(?:uma\s+despesa|despesa|gasto|receita|entrada|no\s+cart[ãa]o|cart[ãa]o|de\s+valor|valor)\b/gi, ' ');

  desc = cleanResidualConnectors(desc);
  const descricao = capitalizeFirst(desc || (kind === 'receita' ? (tipoReceita === 'salario' ? 'Salário' : 'Renda extra') : categoria));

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
