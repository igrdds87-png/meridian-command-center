import type { FinanceData, FinanceExpense } from '../../../database/types';
import { formatCurrency, getExpensesForMonth } from '../../../modules/finance/financeEngine';
import { formatLocalDate } from '../../../utils/dates';
import type { Entities, Proposal, Repo } from '../engineTypes';
import type { Intent } from '../intentClassifier';
import { fold, parseMoneyPtBr } from '../textNormalizer';

export function financialPlan(
  repo: Repo,
  original: FinanceData,
  id: Intent,
  raw: string,
  e: Entities,
  now: Date,
): Proposal | string {
  const finance = structuredClone(original);
  const today = formatLocalDate(now),
    month = today.slice(0, 7);
  const n = fold(raw);
  const installments = n.match(/\b(\d+)\s*(?:x|vezes)\b/);
  const source = n.replace(/\b(?:em )?\d+\s*(?:x|vezes)\b/, '');
  const amount = e.amount ?? parseMoneyPtBr(source) ?? 0;
  if (id !== 'MARCAR_PAGO' && /(?:-\s*\d|\bmenos\b)/.test(source)) return 'Confira o valor informado.';
  const saldo = finance.saldoEmConta ?? 0;
  const people = finance.receivables ?? [];
  const currency = formatCurrency(amount);
  let summary = '';
  if (id === 'MARCAR_PAGO') {
    const target = n
      .replace(
        /^(?:marque|marca|marcar|paguei|dar baixa em|dar baixa) (?:a |o )?(?:conta (?:de )?)?/,
        '',
      )
      .replace(/ (?:como )?pag[oa]$/, '');
    const matches = getExpensesForMonth(finance.expenses, month, finance.statuses).filter(
      (x) => !x.pago && fold(x.nome) === target,
    );
    if (matches.length !== 1) return 'Não identifiquei uma única conta pendente com esse nome.';
    const item = matches[0];
    finance.statuses[item.statusKey] = 'pago';
    summary = 'Marcar ' + item.nome + ' de ' + formatCurrency(item.valor) + ' como paga neste mês';
  } else if (id === 'RECEBER_DIVIDA') {
    const matches = people.filter(
      (p) =>
        p.status === 'pendente' &&
        p.valorRestante > 0 &&
        (' ' + n + ' ').includes(' ' + fold(p.nome) + ' '),
    );
    if (matches.length !== 1) return 'Não identifiquei uma única dívida pendente com esse nome.';
    const person = matches[0];
    const paid = amount || person.valorRestante;
    if (!amount && /\d/.test(n)) return 'Confira o valor do recebimento.';
    if (paid > person.valorRestante || /-\s*\d|\bzero\b/.test(n))
      return 'Confira o valor do recebimento.';
    e.person = person.nome;
    e.amount = paid;
    person.valorRestante = Number((person.valorRestante - paid).toFixed(2));
    if (!person.valorRestante) person.status = 'recebido';
    person.updatedAt = +now;
    finance.saldoEmConta = Number((saldo + paid).toFixed(2));
    summary = 'Receber ' + formatCurrency(paid) + ' de ' + person.nome + ' e somar ao saldo';
  } else {
    if (!amount && !(id === 'ATUALIZAR_SALDO' && /\b(?:0|zero)\b/.test(source))) return 'valor';
    if (!Number.isFinite(amount) || amount < 0 || /-\s*\d/.test(n)) return 'Confira o valor informado.';
    e.amount = amount;
    switch (id) {
      case 'ATUALIZAR_SALDO':
        finance.saldoEmConta = amount;
        summary = 'Definir o saldo em conta em ' + currency;
        break;
      case 'MOVIMENTAR_SALDO': {
        const out = /^(?:tirei|gastei|saiu|saquei|retirei)/.test(n);
        finance.saldoEmConta = Number((saldo + (out ? -amount : amount)).toFixed(2));
        summary =
          (out ? 'Retirar ' : 'Adicionar ') +
          currency +
          '. Novo saldo de ' +
          formatCurrency(finance.saldoEmConta);
        break;
      }
      case 'CRIAR_A_RECEBER': {
        const name =
          e.person ||
          raw.match(/^(?:[ao] )?(.+?) (?:me deve|(?:tá |ta |está |esta )?me devendo)\b/i)?.[1] ||
          raw.match(/(?:para|pra|pro|ao|da|do|de) (?:[ao] )?([\p{L} ]+?)(?: \d|$)/iu)?.[1];
        if (!name) return 'nome';
        e.person = name;
        const matches = people.filter((p) => p.status === 'pendente' && fold(p.nome) === fold(name));
        if (matches.length > 1) return 'Encontrei mais de uma dívida com esse nome.';
        const p = matches[0];
        if (p) {
          p.valorTotal = Number((p.valorTotal + amount).toFixed(2));
          p.valorRestante = Number((p.valorRestante + amount).toFixed(2));
          p.updatedAt = +now;
        } else
          finance.receivables = [
            {
              id: 'rec_' + crypto.randomUUID(),
              nome: name,
              valorTotal: amount,
              valorRestante: amount,
              data: today,
              status: 'pendente',
              updatedAt: +now,
              observacao: '',
            },
            ...people,
          ];
        summary = (p ? 'Somar ' : 'Registrar ') + currency + ' a receber de ' + name;
        break;
      }
      case 'LANCAR_CONTA_OU_CARTAO': {
        const count = installments ? +installments[1] : 1;
        if (count < 1 || count > 48) return 'Confira a quantidade de parcelas.';
        const card = /cartao|parcelado/.test(n) || !!installments;
        const nome =
          raw
            .replace(/^(?:gastei|comprei|lan[çc][ae]r?|nova despesa) /i, '')
            .replace(
              /(?:em )?\d+\s*(?:x|vezes)\b|(?:no )?cart[aã]o|parcelado|(?:r\$\s*)?[\d.,]+ *(?:reais?|conto|pila)?/gi,
              ' ',
            )
            .replace(/^.*?\breais?\b/i, '')
            .trim()
            .replace(/^(?:com|em|no|na|de|para) | (?:de|por)$/gi, '')
            .trim() || 'Despesa';
        const expense: FinanceExpense = {
          id: 'exp-voice-' + crypto.randomUUID(),
          nome,
          categoria: card ? 'Cartão' : 'Outros',
          valor: Number((amount / count).toFixed(2)),
          diaVencimento: now.getDate(),
          responsavel: /\bmae\b/.test(n) ? 'Mãe' : 'Igor',
          tipo: card ? 'cartao' : 'fixo',
          recorrente: false,
          parcelaInicial: 1,
          totalParcelas: count,
          mesInicio: month,
          mesesExcluidos: [],
          mesFim: null,
        };
        finance.expenses.push(expense);
        e.title = nome;
        summary =
          'Lançar ' +
          nome +
          ' para ' +
          expense.responsavel +
          ' em ' +
          (card ? 'Cartão' : 'Minhas Contas') +
          ', ' +
          count +
          ' vez' +
          (count === 1 ? '' : 'es') +
          ' de ' +
          formatCurrency(expense.valor);
        break;
      }
      default:
        return 'Não reconheci esse lançamento.';
    }
  }
  async function replace(expected: FinanceData, next: FinanceData) {
    const current = (await repo.loadAllData({ readOnly: true })).finance;
    if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('stale');
    await repo.saveFinanceData(next, expected);
  }
  return {
    summary,
    async execute() {
      await replace(original, finance);
      return {
        reply: 'Feito. Alteração financeira registrada.',
        actionSummary: summary,
        undo: () => replace(finance, original),
      };
    },
  };
}
