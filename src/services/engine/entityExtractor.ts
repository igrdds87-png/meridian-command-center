import type { CalendarEventCategory } from '../../database/types';
import { parseTemporalAndRecurrence } from './dateRecurrenceParser';
import { capitalizeFirst, stripAccents } from './normalizer';

export interface ParsedReminderData {
  titulo: string;
  lista: string;
  valor?: number;
  dataInicio: string; // YYYY-MM-DD
  horario?: string; // HH:mm
  recorrencia: 'nenhuma' | 'diaria' | 'semanal' | 'mensal' | 'anual';
  diaDoMes?: number;
  diasSemanaRecorrentes?: string[];
  recorrenteContinuo: boolean;
  prioridade: 'baixa' | 'normal' | 'alta';
}

export interface ParsedFinanceData {
  tipo: 'despesa' | 'receita';
  descricao: string;
  valor: number;
  categoria: string;
  data: string; // YYYY-MM-DD
  parcelas: number;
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

const MESES_PT: Record<string, number> = {
  janeiro: 0, fevereiro: 1, marco: 2, março: 2, abril: 3, maio: 4, junho: 5,
  julho: 6, agosto: 7, setembro: 8, outubro: 9, novembro: 10, dezembro: 11,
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

function formatarNomeLista(nome: string): string {
  const preposicoes = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'a', 'o']);
  return nome
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((p, idx) => (idx > 0 && preposicoes.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function formatarTituloPreservandoMarcas(texto: string): string {
  const limpo = texto.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!limpo) return '';
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

function toISODate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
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
  return toISODate(new Date(targetAno, targetMes, diaValido));
}

function parseMonetario(rawInteiro: string, rawCentavos?: string): number {
  const limpo = rawInteiro.replace(/\./g, '').replace(',', '.');
  const base = parseFloat(limpo);
  if (Number.isNaN(base)) return 0;
  if (rawCentavos) {
    const cents = parseInt(rawCentavos, 10);
    if (!Number.isNaN(cents)) return Math.round((base + cents / 100) * 100) / 100;
  }
  return Math.round(base * 100) / 100;
}

export function extractReminderEntities(
  rawInput: string,
  existingLists: string[] = [],
  now: Date = new Date()
): ParsedReminderData {
  let working = rawInput
    .replace(/^(?:ei\s+|oi\s+|ol[áa]\s+)?meridian[\s,:-]*/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();

  working = normalizarNumerosDeDia(working);

  // 1. Extrair e REMOVER Prioridade
  let prioridade: ParsedReminderData['prioridade'] = 'normal';
  if (/\b(?:com\s+)?prioridade\s+alta\b|\burgente\b|\bimportante\b/i.test(working)) {
    prioridade = 'alta';
    working = working.replace(/\b(?:com\s+)?prioridade\s+alta\b|\burgente\b/gi, ' ');
  } else if (/\b(?:com\s+)?prioridade\s+baixa\b/i.test(working)) {
    prioridade = 'baixa';
    working = working.replace(/\b(?:com\s+)?prioridade\s+baixa\b/gi, ' ');
  }

  // 2. Extrair e REMOVER Valor Monetário (ex.: "no valor de R$ 100", "de 45,90 reais", "R$ 100")
  let valor: number | undefined;
  const valorPatterns = [
    /(?:,?\s*(?:no\s+valor\s+de|com\s+(?:o\s+)?valor\s+de|valor\s+de|valor|custando|por))\s*R\$\s*(\d+(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/i,
    /(?:,?\s*)R\$\s*(\d+(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/i,
    /(?:,?\s*(?:no\s+valor\s+de|com\s+(?:o\s+)?valor\s+de|valor\s+de|valor|custando))\s*(\d+(?:[.,]\d{1,2})?)\s*(?:reais)?(?:\s+e\s+(\d{1,2})\s*centavos?)?/i,
    /(?:,?\s*(?:de|por))\s*(\d+(?:[.,]\d{1,2})?)\s*reais(?:\s+e\s+(\d{1,2})\s*centavos?)?/i,
  ];

  for (const rx of valorPatterns) {
    const m = working.match(rx);
    if (m && m[1]) {
      valor = parseMonetario(m[1], m[2]);
      working = working.replace(m[0], ' ');
      break;
    }
  }

  // 3. Extrair e REMOVER Recorrência (incluindo expressões coloquiais de fala contínua)
  let recorrencia: ParsedReminderData['recorrencia'] = 'nenhuma';
  let recorrenteContinuo = false;
  let diasSemanaRecorrentes: string[] | undefined;

  const mensalPatterns = [
    /(?:e\s+)?(?:que\s+)?(?:se\s+)?repita\s+(?:nos\s+outros\s+m[eê]s(?:es)?|nos\s+pr[óo]ximos\s+m[eê]s(?:es)?|todos?\s+os?\s+m[eê]s(?:es)?|todo\s+m[eê]s|a\s+cada\s+m[eê]s|mensalmente)(?:\s+na\s+mesma\s+data)?/gi,
    /(?:nos\s+outros\s+m[eê]s(?:es)?|nos\s+pr[óo]ximos\s+m[eê]s(?:es)?)(?:\s+na\s+mesma\s+data)?/gi,
    /(?:e\s+)?(?:que\s+)?(?:se\s+)?repita(?:\s+na\s+mesma\s+data)?/gi,
    /\bna\s+mesma\s+data\b/gi,
    /(?:e\s+)?(?:os\s+)?meses\s+repetitivos(?:\s+assim)?(?:\s+da\s+mesma\s+forma)?/gi,
    /(?:para\s+(?:se\s+)?)?repetir\s+(?:todos?\s+os?\s+m[eê]s(?:es)?|todo\s+m[eê]s|mensalmente|sempre|assim)/gi,
    /(?:que\s+fique\s+(?:sempre\s+)?)?(?:indo\s+)?(?:de|a)\s+cada\s+m[eê]s/gi,
    /todos?\s+os?\s+m[eê]s(?:es)?/gi,
    /todo\s+m[eê]s/gi,
    /mensal(?:mente)?/gi,
    /(?:assim\s+)?da\s+mesma\s+forma/gi,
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
        new Set(
          diasEncontrados.map((d) =>
            d.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          )
        )
      );
    }
    working = working.replace(semanalRegex, ' ');
  }

  if (/\btoda\s+semana\b|\bsemanal(?:mente)?\b/i.test(working)) {
    recorrencia = 'semanal';
    recorrenteContinuo = true;
    working = working.replace(/\btoda\s+semana\b|\bsemanal(?:mente)?\b/gi, ' ');
  }

  if (/\btodos?\s+os?\s+dias\b|\bdiariamente\b|\btodo\s+dia\b(?!\s+\d)/i.test(working)) {
    recorrencia = 'diaria';
    recorrenteContinuo = true;
    working = working.replace(/\btodos?\s+os?\s+dias\b|\bdiariamente\b|\btodo\s+dia\b(?!\s+\d)/gi, ' ');
  }

  if (/\btodo\s+ano\b|\banual(?:mente)?\b/i.test(working)) {
    recorrencia = 'anual';
    recorrenteContinuo = true;
    working = working.replace(/\btodo\s+ano\b|\banual(?:mente)?\b/gi, ' ');
  }

  // 4. Extrair e REMOVER Data e Horário
  let diaDoMes: number | undefined;
  let dataInicio = toISODate(now);

  const todoDiaNumRegex = /(?:(?:para|pra)\s+pagar\s+)?\btodo\s+dia\s+(\d{1,2})\b/i;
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
    const diaMesNomeRegex =
      /\b(?:no\s+)?dia\s+(\d{1,2})\s+de\s+(janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/i;
    const diaMesBarraRegex = /\b(?:no\s+)?dia\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i;
    const diaSimplesRegex = /\b(?:no\s+|pro\s+|para\s+o\s+|para\s+)?dia\s+(\d{1,2})\b/i;

    if (diaMesNomeRegex.test(working)) {
      const m = working.match(diaMesNomeRegex)!;
      const d = parseInt(m[1], 10);
      const mesIdx = MESES_PT[m[2].toLowerCase()];
      let anoTarget = now.getFullYear();
      const candidato = new Date(anoTarget, mesIdx, d);
      if (candidato < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
        anoTarget += 1;
      }
      diaDoMes = d;
      dataInicio = toISODate(new Date(anoTarget, mesIdx, d));
      working = working.replace(diaMesNomeRegex, ' ');
    } else if (diaMesBarraRegex.test(working)) {
      const m = working.match(diaMesBarraRegex)!;
      const d = parseInt(m[1], 10);
      const mesIdx = parseInt(m[2], 10) - 1;
      const anoTarget = m[3]
        ? m[3].length === 2
          ? 2000 + parseInt(m[3], 10)
          : parseInt(m[3], 10)
        : now.getFullYear();
      diaDoMes = d;
      dataInicio = toISODate(new Date(anoTarget, mesIdx, d));
      working = working.replace(diaMesBarraRegex, ' ');
    } else if (diaSimplesRegex.test(working)) {
      const m = working.match(diaSimplesRegex)!;
      diaDoMes = Math.min(31, Math.max(1, parseInt(m[1], 10)));
      dataInicio = calcularProximoDiaDoMes(diaDoMes, now);
      working = working.replace(diaSimplesRegex, ' ');
    } else if (/\bdepois\s+de\s+amanh[ãa](?=\s|$|[,.!?])/i.test(working)) {
      const d = new Date(now);
      d.setDate(now.getDate() + 2);
      dataInicio = toISODate(d);
      working = working.replace(/\b(?:para\s+|pra\s+)?depois\s+de\s+amanh[ãa](?=\s|$|[,.!?])/gi, ' ');
    } else if (/\bamanh[ãa](?=\s|$|[,.!?])/i.test(working)) {
      const d = new Date(now);
      d.setDate(now.getDate() + 1);
      dataInicio = toISODate(d);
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
  } else if (/\b(?:ao\s+)?meio[- ]dia\b/i.test(working)) {
    horario = '12:00';
    working = working.replace(/\b(?:ao\s+)?meio[- ]dia\b/gi, ' ');
  }

  // 5. Extrair e REMOVER Lista/Categoria (priorizando listas existentes e parando antes de título/verbos)
  let lista = 'Geral';
  let listExtracted = false;

  const sortedExisting = [...existingLists].sort((a, b) => b.length - a.length);
  for (const existing of sortedExisting) {
    const escaped = existing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingPattern = new RegExp(
      `(?:(?:l[áa]|a[íi]|aqui)\\s+)?(?:(?:na|para\\s+a|pra|em|da|dentro\\s+da)\\s+lista\\s+(?:de\\s+|da\\s+|do\\s+)?|(?:na|no|em|para|pra)\\s+)${escaped}\\b`,
      'i'
    );
    if (existingPattern.test(working)) {
      lista = existing;
      working = working.replace(existingPattern, ' ');
      listExtracted = true;
      break;
    }
  }

  if (!listExtracted) {
    const listRegex =
      /(?:(?:l[áa]|a[íi]|aqui)\s+)?(?:na|para\s+a|pra|em|da|dentro\s+da)\s+(?:lista|categoria)\s+(?:de\s+|da\s+|do\s+)?([a-zA-ZÀ-ÿ0-9\s]+?)(?=\s*(?:,|\b(?:com\s+o\s+t[íi]tulo|no\s+t[íi]tulo|o\s+t[íi]tulo|t[íi]tulo|chamado|com\s+nome)\b|\b(?:para|pra)\s+(?:pagar|comprar|colocar|botar|adicionar|lembrar|fazer|lavar|limpar|estudar|levar|pegar|buscar|marcar|agendar|anotar)\b|\b(?:o\s+lembrete|a\s+tarefa|o\s+item|que\s+eu|que\s+preciso|no\s+dia|todo\s+dia|dia\s+\d+|a\s+cada|para\s+se\s+repetir|repetir|todos\s+os|[àa]s\s+\d|hoje|amanh[ãa]|coloca|adiciona|cria|crie|bota)\b)|$)/i;

    const listMatch = working.match(listRegex);
    if (listMatch && listMatch[1]) {
      const rawListName = listMatch[1].trim();
      const normalizedTarget = rawListName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const matchedExisting = existingLists.find(
        (l) => l.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === normalizedTarget
      );
      lista = matchedExisting || formatarNomeLista(rawListName);
      working = working.replace(listMatch[0], ' ');
    }
  }

  // 6. EXTRAÇÃO PRIORITÁRIA POR MARCADOR EXPLÍCITO DE TÍTULO (com suporte a auto-correção de fala!)
  // Ex.: "...com o título compra no título Wi-Fi da Vivo" -> captura a última declaração ("Wi-Fi da Vivo")
  working = working.replace(/\s+/g, ' ').trim();
  const explicitTitleMarker =
    /(?:com\s+o\s+t[íi]tulo|no\s+t[íi]tulo|o\s+t[íi]tulo|t[íi]tulo\s*:?|chamado(?:\s+de)?|com\s+(?:o\s+)?nome(?:\s+de)?)\s+/gi;

  let lastMarkerEnd = -1;
  let markerMatch: RegExpExecArray | null;
  while ((markerMatch = explicitTitleMarker.exec(working)) !== null) {
    lastMarkerEnd = markerMatch.index + markerMatch[0].length;
  }

  if (lastMarkerEnd !== -1) {
    const rawExplicitTitle = working
      .slice(lastMarkerEnd)
      .split(/\s*(?:;|,(?!\d))\s*/)[0]
      .replace(/^(?:de|do|da|o|a)\s+/i, '')
      .replace(/\s+(?:para\s+pagar|para\s+comprar|na\s+lista|em\s+contas)$/i, '')
      .trim();

    const tituloExplicito = formatarTituloPreservandoMarcas(rawExplicitTitle);
    if (tituloExplicito) {
      return {
        titulo: tituloExplicito,
        lista,
        valor,
        dataInicio,
        horario,
        recorrencia,
        diaDoMes,
        diasSemanaRecorrentes,
        recorrenteContinuo,
        prioridade,
      };
    }
  }

  // 7. FALLBACK SUBTRATIVO (quando não houve marcador explícito "título/chamado")
  let previous = '';
  while (working !== previous) {
    previous = working;
    working = working
      .replace(
        /^(?:por\s+favor|quero|preciso|pode|consegue|vai|coloc(?:a|ar)|coloque|adicion(?:a|ar|e)|cri(?:a|ar|e)|bot(?:a|ar|e)|lembr(?:a|ar|e)|anot(?:a|ar|e)|registr(?:a|ar|e)|salv(?:a|ar|e)|inser(?:e|ir)|insira|pagar|comprar|(?:um|uma|ou|o|a)\s+lembrete|(?:um|uma|ou|o|a)\s+tarefa|lembrete|tarefa|l[áa]|a[íi]|aqui|para|pra|de|que|me|ou|o|a|os|as)\b[\s,:-]*/i,
        ''
      )
      .replace(/[\s,:-]+(?:no|na|nos|nas|de|do|da|dos|das|para|pra|pro|em|com|e|que|fique|sempre|indo|l[áa]|a[íi]|aqui|pagar|comprar)$/i, '')
      .trim();
  }

  const titulo = formatarTituloPreservandoMarcas(working);

  return {
    titulo,
    lista,
    valor,
    dataInicio,
    horario,
    recorrencia,
    diaDoMes,
    diasSemanaRecorrentes,
    recorrenteContinuo,
    prioridade,
  };
}

export function extractFinanceEntities(rawInput: string, now: Date = new Date()): ParsedFinanceData | null {
  let working = rawInput
    .replace(/^(?:ei\s+|oi\s+|ol[áa]\s+)?meridian[\s,:-]*/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();

  const isReceita = /\b(?:recebi|ganhei|entrou|sal[áa]rio|bolsa|est[áa]gio|reembolso|pix\s+recebido)\b/i.test(working);
  const tipo: ParsedFinanceData['tipo'] = isReceita ? 'receita' : 'despesa';

  const valorMatch =
    working.match(/R\$\s*(\d+(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/i) ||
    working.match(/(\d+(?:[.,]\d{1,2})?)\s*reais(?:\s+e\s+(\d{1,2})\s*centavos?)?/i);

  if (!valorMatch) return null;
  const valor = parseMonetario(valorMatch[1], valorMatch[2]);
  working = working.replace(valorMatch[0], ' ');

  let parcelas = 1;
  const parcelasMatch = working.match(/\b(?:em\s+)?(\d{1,2})\s*(?:x|vezes)\b|\bparcelado\s+em\s+(\d{1,2})\b/i);
  if (parcelasMatch) {
    parcelas = Math.max(1, parseInt(parcelasMatch[1] || parcelasMatch[2], 10));
    working = working.replace(parcelasMatch[0], ' ');
  }

  let data = toISODate(now);
  if (/\bontem\b/i.test(working)) {
    const d = new Date(now);
    d.setDate(now.getDate() - 1);
    data = toISODate(d);
    working = working.replace(/\bontem\b/gi, ' ');
  } else if (/\bhoje\b/i.test(working)) {
    working = working.replace(/\bhoje\b/gi, ' ');
  }

  const lower = working.toLowerCase();
  let categoria = isReceita ? 'Renda' : 'Outros';
  if (!isReceita) {
    if (/uber|99|gasolina|combust[íi]vel|estacionamento|[ôo]nibus|passagem|recarga\s+carro|byd/.test(lower)) {
      categoria = 'Transporte';
    } else if (/almo[çc]o|jantar|lanche|pizza|sushi|mercado|supermercado|a[çc]a[íi]|padaria|caf[ée]|comida|restaurante/.test(lower)) {
      categoria = 'Alimentação';
    } else if (/faculdade|xerox|impress[ãa]o|livro|apostila|curso/.test(lower)) {
      categoria = 'Faculdade';
    } else if (/internet|wi-?fi|luz|energia|[áa]gua|celular|vivo|claro|tim|aluguel|condom[íi]nio/.test(lower)) {
      categoria = 'Contas Fixas';
    } else if (/shampoo|condicionador|desodorante|farm[áa]cia|rem[ée]dio|barba|cabelo|perfume/.test(lower)) {
      categoria = 'Cuidados Pessoais';
    }
  }

  let prev = '';
  working = working.replace(/\s+/g, ' ').trim();
  while (working !== prev) {
    prev = working;
    working = working
      .replace(/^(?:eu\s+)?(?:gastei|paguei|comprei|recebi|ganhei|entrou|lan[çc]a(?:r)?|registra(?:r)?|adiciona(?:r)?|uma\s+despesa|uma\s+receita|de|no|na|em|com|por|o|a)\b[\s,:-]*/i, '')
      .replace(/[\s,:-]+(?:no|na|em|de|do|da|com|por)$/i, '')
      .trim();
  }

  const descricao = formatarTituloPreservandoMarcas(working) || categoria;

  return { tipo, descricao, valor, categoria, data, parcelas };
}

/* ==========================================================================
   EXTRAÇÃO DE COMPROMISSOS DA AGENDA
   ========================================================================== */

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

  const fallbackDate = toISODate(now);

  return {
    titulo,
    data: temporal.dataInicio || fallbackDate,
    horaInicio: temporal.horario,
    local,
    categoria,
  };
}
