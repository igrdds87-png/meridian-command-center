import {
  deleteReminder,
  loadAllData,
  saveFinanceData,
  saveReminder,
  saveReminderList,
} from '../../database/repositories';
import type { FinanceExpense, FinanceReceivable } from '../../database/types';
import {
  calculateMonthSummary,
  formatCurrency,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../../modules/finance/financeEngine';
import { getTodayStr } from '../../utils/dates';

export interface VoiceEngineResult {
  reply: string;
  understoodText: string;
  actionSummary?: string;
  undo?: () => Promise<void>;
  expectFollowUp?: boolean;
  isError?: boolean;
}

type VoiceIntent =
  | 'ATUALIZAR_SALDO'
  | 'MOVIMENTAR_SALDO'
  | 'CRIAR_A_RECEBER'
  | 'RECEBER_DIVIDA'
  | 'CONSULTAR_FINANCAS'
  | 'LANCAR_CONTA_OU_CARTAO'
  | 'MARCAR_PAGO'
  | 'LEMBRETE_LISTA'
  | 'DESFAZER';

interface PendingSlotContext {
  intent: VoiceIntent;
  personName?: string;
  title?: string;
  expiresAt: number;
}

const undoStack: Array<{ label: string; fn: () => Promise<void> }> = [];
let pendingSlot: PendingSlotContext | null = null;

function pushUndo(label: string, fn: () => Promise<void>): void {
  undoStack.push({ label, fn });
  if (undoStack.length > 10) undoStack.shift();
}

export function normalizePtBr(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(?:meridian|miridia|oi|ola|por favor|tipo|entao|ai|olha)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const UNITS: Record<string, number> = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16,
  dezessete: 17, dezoito: 18, dezenove: 19,
};
const TENS: Record<string, number> = {
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50,
  sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
};
const HUNDREDS: Record<string, number> = {
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300,
  quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700,
  oitocentos: 800, novecentos: 900,
};

function parseSpokenNumberChunk(tokens: string[]): number | null {
  let total = 0;
  let current = 0;
  let matched = false;

  for (const tok of tokens) {
    if (tok === 'e') continue;
    if (tok === 'mil') {
      current = current === 0 ? 1000 : current * 1000;
      total += current;
      current = 0;
      matched = true;
    } else if (HUNDREDS[tok] !== undefined) {
      current += HUNDREDS[tok];
      matched = true;
    } else if (TENS[tok] !== undefined) {
      current += TENS[tok];
      matched = true;
    } else if (UNITS[tok] !== undefined) {
      current += UNITS[tok];
      matched = true;
    } else if (/^\d+(?:[.,]\d+)?$/.test(tok)) {
      const normalized = tok.includes(',')
        ? tok.replace(/\./g, '').replace(',', '.')
        : /^\d{1,3}(?:\.\d{3})+$/.test(tok)
          ? tok.replace(/\./g, '')
          : tok;
      const n = Number(normalized);
      if (Number.isFinite(n)) {
        current += n;
        matched = true;
      }
    } else {
      break;
    }
  }
  if (!matched) return null;
  return total + current;
}

export function parseMoneyPtBr(text: string): number | null {
  const norm = normalizePtBr(text);

  // 1. Formato numérico direto com centavos falados: "35 e 50" ou "48 reais e 50 centavos"
  const numWithCents = norm.match(
    /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:reais?|conto|pila)?\s+e\s+(\d{1,2})\s*(?:centavos?)?\b/
  );
  if (numWithCents) {
    const baseStr = numWithCents[1].includes(',')
      ? numWithCents[1].replace(/\./g, '').replace(',', '.')
      : numWithCents[1].replace(/\./g, '');
    const base = Number(baseStr);
    const cents = Number(numWithCents[2]);
    if (Number.isFinite(base) && Number.isFinite(cents)) {
      return Number((base + cents / 100).toFixed(2));
    }
  }

  // 2. Dígitos simples: "150,50", "r$ 80", "1.200", "50"
  const digitMatch = norm.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\b/);
  if (digitMatch) {
    const raw = digitMatch[1];
    const clean = raw.includes(',')
      ? raw.replace(/\./g, '').replace(',', '.')
      : /^\d{1,3}(?:\.\d{3})+$/.test(raw)
        ? raw.replace(/\./g, '')
        : raw;
    const val = Number(clean);
    if (Number.isFinite(val) && val > 0) return Number(val.toFixed(2));
  }

  // 3. Extenso PT-BR: "trinta e cinco e cinquenta", "mil e quinhentos", "vinte conto", "cem pila"
  const words = norm.replace(/[^\w\s]/g, ' ').split(/\s+/).filter(Boolean);
  const numWordSet = new Set([
    ...Object.keys(UNITS),
    ...Object.keys(TENS),
    ...Object.keys(HUNDREDS),
    'mil',
  ]);

  for (let i = 0; i < words.length; i += 1) {
    if (!numWordSet.has(words[i])) continue;
    // Verifica padrão "<reais> e <centavos>" quando há "reais e" ou "e cinquenta" no fim
    const slice = words.slice(i);
    const reaisIdx = slice.findIndex((w) => w === 'real' || w === 'reais' || w === 'conto' || w === 'pila');
    if (reaisIdx > 0) {
      const reaisVal = parseSpokenNumberChunk(slice.slice(0, reaisIdx));
      if (reaisVal !== null && reaisVal > 0) {
        const after = slice.slice(reaisIdx + 1);
        if (after[0] === 'e' && after.length > 1) {
          const centsVal = parseSpokenNumberChunk(after.slice(1));
          if (centsVal !== null && centsVal > 0 && centsVal < 100) {
            return Number((reaisVal + centsVal / 100).toFixed(2));
          }
        }
        return Number(reaisVal.toFixed(2));
      }
    }

    // Padrão "trinta e cinco e cinquenta" (dois "e" seguidos de dezena de centavos)
    const val = parseSpokenNumberChunk(slice);
    if (val !== null && val > 0) {
      // Verifica se sobrou "e <centavos>" após o bloco principal
      return Number(val.toFixed(2));
    }
  }

  return null;
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function fuzzyMatchName<T>(
  queryText: string,
  items: T[],
  getName: (item: T) => string
): T | null {
  const normQuery = normalizePtBr(queryText);
  const queryWords = normQuery.split(/\s+/).filter((w) => w.length >= 2);
  let best: { item: T; score: number } | null = null;

  for (const item of items) {
    const target = normalizePtBr(getName(item));
    if (!target) continue;
    if (normQuery.includes(target)) return item;

    const targetWords = target.split(/\s+/).filter(Boolean);
    const candidates = targetWords.length === 1 ? queryWords : [normQuery, ...queryWords];
    for (const cand of candidates) {
      const dist = levenshteinDistance(cand, target);
      const maxLen = Math.max(cand.length, target.length);
      const sim = maxLen > 0 ? 1 - dist / maxLen : 0;
      if (dist <= 2 || sim >= 0.72) {
        if (!best || sim > best.score) {
          best = { item, score: sim };
        }
      }
    }
  }
  return best?.item || null;
}

function extractProperName(rawText: string): string | null {
  const patterns = [
    /(?:^|\s)(?:a|o)\s+([A-ZÀ-Úa-zà-ú]{2,})\s+(?:me\s+deve|ta\s+me\s+devendo|esta\s+me\s+devendo|pagou|me\s+pagou)/i,
    /\b([A-ZÀ-Úa-zà-ú]{2,})\s+(?:me\s+deve|ta\s+me\s+devendo|esta\s+me\s+devendo|me\s+pagou|pagou)\b/i,
    /\b(?:emprestei|mandei|passei)\s+.*?\b(?:para|pra|pro|a|ao)\s+(?:a\s+|o\s+)?([A-ZÀ-Úa-zà-ú]{2,})\b/i,
    /\b(?:divida|receber|recebi|quita(?:r)?|abate(?:r)?)\s+.*?\b(?:da|do|de)\s+([A-ZÀ-Úa-zà-ú]{2,})\b/i,
  ];
  const blocked = new Set(['conta', 'banco', 'saldo', 'cartao', 'reais', 'dinheiro', 'hoje', 'ontem', 'minha', 'meu']);
  for (const pat of patterns) {
    const m = rawText.match(pat);
    if (m?.[1] && !blocked.has(normalizePtBr(m[1]))) {
      const n = m[1].trim();
      return n.charAt(0).toUpperCase() + n.slice(1).toLowerCase();
    }
  }
  return null;
}

const INTENT_RULES: Array<{ intent: VoiceIntent; triggers: Array<{ re: RegExp; weight: number }> }> = [
  {
    intent: 'DESFAZER',
    triggers: [{ re: /\b(?:desfaz|desfazer|volta atras|cancela ultima|reverter)\b/, weight: 10 }],
  },
  {
    intent: 'RECEBER_DIVIDA',
    triggers: [
      { re: /\b(?:me pagou|pagou)\b/, weight: 5 },
      { re: /\b(?:recebi .* (?:da|do|de)|quita|quitar|abate|abater)\b/, weight: 6 },
      { re: /\bdivida\b/, weight: 3 },
    ],
  },
  {
    intent: 'CRIAR_A_RECEBER',
    triggers: [
      { re: /\b(?:me deve|ta me devendo|esta me devendo|devendo)\b/, weight: 7 },
      { re: /\b(?:emprestei|a receber|anota divida)\b/, weight: 7 },
    ],
  },
  {
    intent: 'ATUALIZAR_SALDO',
    triggers: [
      { re: /\b(?:tenho .* na conta|saldo atual|meu saldo e|coloca .* em conta|define saldo|atualiza saldo)\b/, weight: 7 },
      { re: /\b(?:em conta|na conta)\b/, weight: 2 },
    ],
  },
  {
    intent: 'MOVIMENTAR_SALDO',
    triggers: [
      { re: /\b(?:entrou .* na conta|tirei .* da conta|gastei .* do saldo|saquei|depositei)\b/, weight: 7 },
      { re: /\b(?:recebi|entrou|saiu)\b/, weight: 4 },
    ],
  },
  {
    intent: 'CONSULTAR_FINANCAS',
    triggers: [
      { re: /\b(?:quanto tenho|quem ta me devendo|quem me deve|total projetado|quanto falta pagar|qual meu saldo|resumo financeiro)\b/, weight: 8 },
      { re: /\b(?:quanto|quais|quem)\b/, weight: 2 },
    ],
  },
  {
    intent: 'MARCAR_PAGO',
    triggers: [
      { re: /\b(?:marca .* pago|marca .* paga|marcar .* pago|paguei a conta|dar baixa)\b/, weight: 8 },
    ],
  },
  {
    intent: 'LANCAR_CONTA_OU_CARTAO',
    triggers: [
      { re: /\b(?:gastei|comprei|lanca|lancar|nova despesa|no cartao|parcelado)\b/, weight: 6 },
    ],
  },
  {
    intent: 'LEMBRETE_LISTA',
    triggers: [
      { re: /\b(?:lembrete|lembra|na lista|adiciona na lista|coloca na lista)\b/, weight: 6 },
    ],
  },
];

function classifyIntent(norm: string): VoiceIntent | null {
  let best: { intent: VoiceIntent; score: number } | null = null;
  for (const rule of INTENT_RULES) {
    let score = 0;
    for (const t of rule.triggers) {
      if (t.re.test(norm)) score += t.weight;
    }
    if (score >= 4 && (!best || score > best.score)) {
      best = { intent: rule.intent, score };
    }
  }
  return best?.intent || null;
}

export async function processVoiceCommand(rawInput: string): Promise<VoiceEngineResult> {
  const understoodText = String(rawInput || '').trim();
  const norm = normalizePtBr(understoodText);
  if (!norm) {
    return {
      reply: 'Não entendi o comando. Pode repetir?',
      understoodText,
      isError: true,
    };
  }

  const now = Date.now();
  const snapshot = await loadAllData();
  const finance = snapshot.finance;
  const saldoAtual = Number(finance.saldoEmConta) || 0;
  const receivables = finance.receivables || [];

  // 1. Slot filling (memória conversacional de 1 turno, validade 8s)
  if (pendingSlot && now <= pendingSlot.expiresAt) {
    const slot = pendingSlot;
    pendingSlot = null;
    const val = parseMoneyPtBr(understoodText);
    if (slot.intent === 'CRIAR_A_RECEBER' && slot.personName && val && val > 0) {
      return executeCreateReceivable(finance, slot.personName, val, understoodText);
    }
    if (slot.intent === 'ATUALIZAR_SALDO' && val !== null) {
      const prev = structuredClone(finance);
      await saveFinanceData({ ...finance, saldoEmConta: val });
      const undo = async () => saveFinanceData(prev);
      pushUndo('Atualizar saldo', undo);
      return {
        reply: `Feito. Saldo em conta atualizado para ${formatCurrency(val)}.`,
        understoodText,
        actionSummary: `Saldo Em Conta: ${formatCurrency(val)}`,
        undo,
      };
    }
  } else {
    pendingSlot = null;
  }

  const intent = classifyIntent(norm);
  const valor = parseMoneyPtBr(understoodText);

  if (intent === 'DESFAZER') {
    const last = undoStack.pop();
    if (!last) {
      return { reply: 'Não há nenhuma ação recente para desfazer.', understoodText };
    }
    await last.fn();
    return { reply: `Pronto. Desfiz: ${last.label}.`, understoodText };
  }

  if (intent === 'ATUALIZAR_SALDO') {
    if (valor === null) {
      pendingSlot = { intent: 'ATUALIZAR_SALDO', expiresAt: now + 8000 };
      return {
        reply: 'Qual é o valor atual em conta?',
        understoodText,
        expectFollowUp: true,
      };
    }
    const prev = structuredClone(finance);
    await saveFinanceData({ ...finance, saldoEmConta: valor });
    const undo = async () => saveFinanceData(prev);
    pushUndo('Atualizar saldo', undo);
    return {
      reply: `Feito. Defini seu saldo em conta para ${formatCurrency(valor)}.`,
      understoodText,
      actionSummary: `Saldo Em Conta: ${formatCurrency(valor)}`,
      undo,
    };
  }

  if (intent === 'MOVIMENTAR_SALDO') {
    if (!valor || valor <= 0) {
      return { reply: 'Não captei o valor da movimentação.', understoodText, isError: true };
    }
    const isOut = /\b(?:tirei|gastei|saiu|saquei|subtrai|retirei)\b/.test(norm);
    const nextSaldo = Number((isOut ? saldoAtual - valor : saldoAtual + valor).toFixed(2));
    const prev = structuredClone(finance);
    await saveFinanceData({ ...finance, saldoEmConta: nextSaldo });
    const undo = async () => saveFinanceData(prev);
    pushUndo(isOut ? 'Saída de saldo' : 'Entrada em saldo', undo);
    return {
      reply: isOut
        ? `Feito. Subtraí ${formatCurrency(valor)} da conta. Saldo atual: ${formatCurrency(nextSaldo)}.`
        : `Feito. Somei ${formatCurrency(valor)} na conta. Saldo atual: ${formatCurrency(nextSaldo)}.`,
      understoodText,
      actionSummary: `Saldo Em Conta: ${formatCurrency(nextSaldo)}`,
      undo,
    };
  }

  if (intent === 'CRIAR_A_RECEBER') {
    const matched = fuzzyMatchName(understoodText, receivables, (r) => r.nome);
    const personName = matched?.nome || extractProperName(understoodText);
    if (!personName) {
      return { reply: 'De quem é esse valor a receber?', understoodText, isError: true };
    }
    if (!valor || valor <= 0) {
      pendingSlot = { intent: 'CRIAR_A_RECEBER', personName, expiresAt: now + 8000 };
      return {
        reply: `Qual o valor da ${personName}?`,
        understoodText,
        expectFollowUp: true,
      };
    }
    return executeCreateReceivable(finance, personName, valor, understoodText);
  }

  if (intent === 'RECEBER_DIVIDA') {
    const pendingList = receivables.filter((r) => r.status === 'pendente' && r.valorRestante > 0);
    const matched = fuzzyMatchName(understoodText, pendingList, (r) => r.nome);
    if (!matched) {
      return {
        reply: 'Não encontrei nenhuma dívida pendente com esse nome em A Receber.',
        understoodText,
        isError: true,
      };
    }
    const payAmount =
      valor && valor > 0 && valor < matched.valorRestante ? valor : matched.valorRestante;
    const remaining = Number((matched.valorRestante - payAmount).toFixed(2));
    const prev = structuredClone(finance);
    const nextReceivables: FinanceReceivable[] = receivables.map((r) =>
      r.id === matched.id
        ? {
            ...r,
            valorRestante: remaining,
            status: remaining <= 0 ? 'recebido' : 'pendente',
            updatedAt: now,
          }
        : r
    );
    const nextSaldo = Number((saldoAtual + payAmount).toFixed(2));
    await saveFinanceData({ ...finance, saldoEmConta: nextSaldo, receivables: nextReceivables });
    const undo = async () => saveFinanceData(prev);
    pushUndo(`Recebimento de ${matched.nome}`, undo);
    return {
      reply:
        remaining <= 0
          ? `Feito. Quitei ${formatCurrency(payAmount)} de ${matched.nome} e somei ao seu saldo em conta.`
          : `Feito. Abati ${formatCurrency(payAmount)} de ${matched.nome} e somei em conta. Ainda restam ${formatCurrency(remaining)}.`,
      understoodText,
      actionSummary: `Recebido ${formatCurrency(payAmount)} de ${matched.nome}`,
      undo,
    };
  }

  if (intent === 'CONSULTAR_FINANCAS') {
    const pending = receivables.filter((r) => r.status === 'pendente' && r.valorRestante > 0);
    const totalAReceber = pending.reduce((acc, r) => acc + r.valorRestante, 0);
    const totalProj = saldoAtual + totalAReceber;

    if (/\b(?:quem|devendo|deve)\b/.test(norm)) {
      if (pending.length === 0) {
        return { reply: 'Ninguém está te devendo no momento.', understoodText };
      }
      const lista = pending.map((p) => `${p.nome} (${formatCurrency(p.valorRestante)})`).join(', ');
      return {
        reply: `A receber de: ${lista}. Total de ${formatCurrency(totalAReceber)}.`,
        understoodText,
      };
    }

    if (/\b(?:falta pagar|contas)\b/.test(norm)) {
      const month = getCurrentMonthKey();
      const inc = getIncomeForMonth(finance.incomeConfig, month);
      const items = getExpensesForMonth(finance.expenses, month, finance.statuses);
      const sum = calculateMonthSummary(items, inc);
      return {
        reply: `Faltam pagar ${formatCurrency(sum.totalIgorPendente)} em Minhas Contas neste mês.`,
        understoodText,
      };
    }

    return {
      reply: `Você tem ${formatCurrency(saldoAtual)} em conta e ${formatCurrency(totalAReceber)} a receber. Total projetado: ${formatCurrency(totalProj)}.`,
      understoodText,
    };
  }

  if (intent === 'MARCAR_PAGO') {
    const matched = fuzzyMatchName(understoodText, finance.expenses, (e) => e.nome);
    if (!matched) {
      return { reply: 'Não encontrei essa conta para marcar como paga.', understoodText, isError: true };
    }
    const month = getCurrentMonthKey();
    const prev = structuredClone(finance);
    await saveFinanceData({
      ...finance,
      statuses: { ...finance.statuses, [`${matched.id}_${month}`]: 'pago' },
    });
    const undo = async () => saveFinanceData(prev);
    pushUndo(`Marcar ${matched.nome} como paga`, undo);
    return {
      reply: `Feito. Marquei ${matched.nome} como paga neste mês.`,
      understoodText,
      actionSummary: `${matched.nome} marcada como paga`,
      undo,
    };
  }

  if (intent === 'LANCAR_CONTA_OU_CARTAO' && valor && valor > 0) {
    const isCartao = /\b(?:cartao|parcelado|vezes|x)\b/.test(norm);
    const parcMatch = norm.match(/\b(\d{1,2})\s*(?:x|vezes)\b/);
    const totalParcelas = parcMatch ? Math.max(1, Math.min(48, Number(parcMatch[1]))) : 1;
    const isMae = /\bmae\b/.test(norm);
    const cleanTitle = understoodText
      .replace(/r\$\s*[\d.,]+|\b\d+(?:[.,]\d+)?\s*(?:reais?|conto|pila|x|vezes)?\b/gi, ' ')
      .replace(/\b(?:gastei|comprei|lanca|lancar|no cartao|cartao|parcelado|em|de|no|na|com|para|pra)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const nome = cleanTitle ? cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1) : 'Despesa';
    const prev = structuredClone(finance);
    const newExp: FinanceExpense = {
      id: `exp-voice-${now}`,
      nome,
      categoria: isCartao ? 'Cartão' : 'Outros',
      valor: Number((valor / totalParcelas).toFixed(2)),
      diaVencimento: new Date().getDate(),
      responsavel: isMae ? 'Mãe' : 'Igor',
      tipo: isCartao || totalParcelas > 1 ? 'cartao' : 'fixo',
      recorrente: false,
      parcelaInicial: 1,
      totalParcelas,
      mesInicio: getCurrentMonthKey(),
      mesesExcluidos: [],
      mesFim: null,
    };
    await saveFinanceData({ ...finance, expenses: [...finance.expenses, newExp] });
    const undo = async () => saveFinanceData(prev);
    pushUndo(`Lançar ${nome}`, undo);
    return {
      reply: `Feito. Lancei ${nome} de ${formatCurrency(valor)} em ${newExp.tipo === 'cartao' ? 'Cartão' : 'Minhas Contas'}.`,
      understoodText,
      actionSummary: `Despesa: ${nome} (${formatCurrency(valor)})`,
      undo,
    };
  }

  if (intent === 'LEMBRETE_LISTA') {
    const matchedList = fuzzyMatchName(understoodText, snapshot.reminderLists, (l) => l.name);
    const targetList = matchedList || (await saveReminderList('Geral', 'graphite'));
    const cleanTitle = understoodText
      .replace(/\b(?:lembrete|lembra(?:r)?|adiciona(?:r)?|coloca(?:r)?|na lista|lista|de|para|pra)\b/gi, ' ')
      .replace(new RegExp(targetList.name, 'gi'), ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const title = cleanTitle ? cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1) : 'Novo lembrete';
    const saved = await saveReminder({
      title,
      description: '',
      date: getTodayStr(),
      time: '',
      priority: 'Normal',
      listId: targetList.id,
      recurrence: 'Nenhuma',
      completed: false,
      completedAt: null,
    });
    const undo = async () => deleteReminder(saved.id);
    pushUndo(`Criar lembrete ${title}`, undo);
    return {
      reply: `Feito. Adicionei ${title} na lista ${targetList.name}.`,
      understoodText,
      actionSummary: `Lembrete: ${title} (${targetList.name})`,
      undo,
    };
  }

  return {
    reply: 'Não reconheci esse comando. Tente falar sobre saldo, valores a receber, contas ou lembretes.',
    understoodText,
    isError: true,
  };
}

async function executeCreateReceivable(
  finance: Awaited<ReturnType<typeof loadAllData>>['finance'],
  personName: string,
  valor: number,
  understoodText: string
): Promise<VoiceEngineResult> {
  const now = Date.now();
  const prev = structuredClone(finance);
  const receivables = finance.receivables || [];
  const existing = receivables.find(
    (r) => r.status === 'pendente' && normalizePtBr(r.nome) === normalizePtBr(personName)
  );

  let nextList: FinanceReceivable[];
  if (existing) {
    nextList = receivables.map((r) =>
      r.id === existing.id
        ? {
            ...r,
            valorTotal: Number((r.valorTotal + valor).toFixed(2)),
            valorRestante: Number((r.valorRestante + valor).toFixed(2)),
            updatedAt: now,
          }
        : r
    );
  } else {
    const novo: FinanceReceivable = {
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `rec_${crypto.randomUUID()}`
          : `rec_${now}`,
      nome: personName,
      valorTotal: valor,
      valorRestante: valor,
      observacao: '',
      data: getTodayStr(),
      status: 'pendente',
      updatedAt: now,
    };
    nextList = [novo, ...receivables];
  }

  await saveFinanceData({ ...finance, receivables: nextList });
  const undo = async () => saveFinanceData(prev);
  pushUndo(`A receber de ${personName}`, undo);
  return {
    reply: `Feito. Registrei ${formatCurrency(valor)} a receber de ${personName}.`,
    understoodText,
    actionSummary: `A Receber: ${personName} (${formatCurrency(valor)})`,
    undo,
  };
}
