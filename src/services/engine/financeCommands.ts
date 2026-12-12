import * as repo from '../../database/repositories';
import type { FinanceData, FinanceExpense, FinanceReceivable } from '../../database/types';
import { addMonths, FINANCE_CATEGORIES, formatCurrency as currency, getExpensesForMonth } from '../../modules/finance/financeEngine';
import { formatLocalDate } from '../../utils/dates';
import type { Outcome } from './engineTypes';
import { fold, normalizeCommand as normalizePtBr } from './textNormalizer';
import { parseWhen } from './dateTimeParser';
import { ask, confirm, context, dateValue, dateRange, fail, field, money, period, present, resolve, round, title, type Reference } from './naturalShared';

function ref(e: FinanceExpense, month: string, paid?: boolean): Reference {
  return { module: 'expense', id: e.id, label: e.nome, month, detail: `${e.nome}, ${currency(e.valor)}, ${e.responsavel}, ${e.tipo}, ${e.categoria}, ${month}${e.diaVencimento ? ', vencimento dia ' + e.diaVencimento : ', sem vencimento informado'}${paid === undefined ? '' : paid ? ', paga' : ', pendente'}` };
}
function receivableRef(r: FinanceReceivable): Reference {
  return { module: 'receivable', id: r.id, label: r.nome, detail: `${r.nome}: original ${currency(r.valorTotal)}, recebido ${currency(r.valorTotal - r.valorRestante)}, restante ${currency(r.valorRestante)}, ${r.data || 'sem data'}, ${r.observacao || ''}` };
}
function plan(original: FinanceData, next: FinanceData, summary: string): Outcome {
  return confirm(summary, async () => {
    await repo.saveFinanceData(next, original);
    const saved = (await repo.loadAllData({ readOnly: true })).finance;
    return { reply: 'Alteração financeira salva.', actionSummary: summary, undo: () => repo.saveFinanceData(original, saved) };
  });
}
const newExpense = /^(?:cadastre|cadastra|registre|registre|crie|criar|adicione|adiciona|inclua|lance|lanca|comprei|gastei|nova despesa)\b/;
const edit = /^(?:mude|muda|altere|edite|corrija|troque|passe|essa conta|esse lancamento|sao |estou na|comecando|responsavel|categoria|valor|nome|pessoa|data|observacao|nota|vencimento|parcela|fixa|no cartao)/;

export async function financeCommands(raw: string, now: Date): Promise<Outcome | null> {
  const n = normalizePtBr(raw); const data = await repo.loadAllData({ readOnly: true }); const f = data.finance;
  const periodInfo = period(raw, now); let month = periodInfo.start;
  const financial = /\b(?:contas?|despesas?|cartao|saldo|dinheiro|recebivel|recebiveis|recebimentos?|a receber|me deve|me devendo|me pagou|parcelas?|financas|financeiro|vencimento|paguei|gastei|comprei)\b/.test(n);
  const continuation = context.module === 'expense' || context.module === 'receivable';
  if (/\b(?:soma pix|some\b|somar\b|selecao pix|total (?:da selecao|pix)|mais \d|menos \d|zerar (?:a )?selecao|zere (?:a )?selecao|retire .*(?:soma|selecao))\b/.test(n)) {
    const projected = getExpensesForMonth(f.expenses, month, f.statuses);
    if (context.pix.month !== month) context.pix = { ids: [], delta: 0, month };
    if (/zer|limp/.test(n)) { context.pix.ids = []; context.pix.delta = 0; }
    const names = projected.filter(e => n.includes(fold(e.nome)));
    for (const e of names) {
      if (/retir|remov|tire/.test(n)) context.pix.ids = context.pix.ids.filter(id => id !== e.id);
      else if (!context.pix.ids.includes(e.id)) context.pix.ids.push(e.id);
    }
    for (const m of n.matchAll(/\b(mais|menos|adicione|subtraia)\s+([\d.,]+)(?:\s+reais)?/g)) context.pix.delta = round(context.pix.delta + (m[1] === 'menos' || m[1] === 'subtraia' ? -1 : 1) * (money(m[2]) || 0));
    if (!names.length && /some|somar/.test(n) && !/\d/.test(n)) return fail('Não identifiquei as contas da soma. Diga os nomes completos.');
    const selected = projected.filter(e => context.pix.ids.includes(e.id));
    window.dispatchEvent(new CustomEvent('meridian:pix', { detail: structuredClone(context.pix) }));
    context.module='expense';context.month=month;
    return { reply: `Soma PIX em ${month}: ${selected.map(e => e.nome).join(', ') || 'nenhuma conta'}, ajuste ${currency(context.pix.delta)}, total ${currency(Math.max(0,round(selected.reduce((a, e) => a + e.valor, 0) + context.pix.delta)))}. É somente cálculo.`,route:'/financeiro?assistant=pix' };
  }
  if (/^(?:meu saldo (?:agora )?e|saldo atual|defina .*saldo|atualize .*saldo|entr(?:ou|aram)|sai(?:u|ram)|depositei|saquei|retirei|tirei|recebi \d)/.test(n) && !(context.module==='receivable'&&/^recebi/.test(n)) && !/\brecebi .+ (?:da|do|de)\b/.test(n)) {
    const value = money(n); if (value === null || value < 0) return ask('Qual é o valor?', answer => financeCommands(raw + ' ' + answer, now).then(r => r!));
    const next = structuredClone(f); const set = /saldo/.test(n); const out = /^(?:saiu|sairam|saquei|retirei|tirei)/.test(n);
    next.saldoEmConta = round(set ? value : (f.saldoEmConta || 0) + (out ? -value : value));
    context.module = 'expense';
    return plan(f, next, `${set ? 'Definir' : out ? 'Subtrair' : 'Somar'} ${currency(value)}; saldo resultante ${currency(next.saldoEmConta)}`);
  }
  const debt = /\b(?:me deve|me devendo)\b/.test(n) && !/^(?:quanto|quem|qual)/.test(n);
  if(newExpense.test(n)&&/recebivel|a receber/.test(n)){
    const person=field(raw,'pessoa|nome|de');const value=field(raw,'valor');
    if(!person)return ask('De quem é esse recebível?',answer=>financeCommands(raw+', pessoa '+answer,now).then(r=>r!));
    if(!value)return ask('Qual é o valor?',answer=>financeCommands(raw+', valor '+answer,now).then(r=>r!));
    return financeCommands(person+' me deve '+value+', data '+(dateValue(raw,now)||formatLocalDate(now))+', observação '+(field(raw,'observacao')||''),now);
  }
  if(/recebivel|recebiveis/.test(n))context.module='receivable';
  const payment = /\b(?:me pagou|recebi .* de|quitar|quite|quitou)\b/.test(n) || (context.module === 'receivable' && /^(?:ele |ela |recebi|pagou|quite)/.test(n));
  if (debt || payment || (context.module === 'receivable' && edit.test(n))) {
    context.module = 'receivable';
    const next = structuredClone(f); next.receivables ??= [];
    if (debt && !payment && !edit.test(n)) {
      let name = raw.slice(0, fold(raw).search(/\s+(?:me deve|(?:ta |esta )?me devendo)/)).replace(/^[oa] /i, '').trim();
      if(/^(?:ele|ela)$/i.test(name)){if(context.selected?.module==='receivable')name=context.selected.label;else return ask('De quem é o valor?',answer=>financeCommands(raw.replace(/^(ele|ela)/i,answer),now).then(r=>r!));}
      const amount = money(n.slice(n.search(/me deve|me devendo/) + 7));
      if (!name) return ask('Quem deve esse valor?', answer => financeCommands(answer + ' me deve ' + n, now).then(r => r!));
      if (!amount || amount <= 0) return ask('Qual o valor?', answer => financeCommands(raw + ' ' + answer, now).then(r => r!));
      const item: FinanceReceivable = { id: 'rec_' + crypto.randomUUID(), nome: name, valorTotal: amount, valorRestante: amount, data: dateValue(raw, now) || formatLocalDate(now), status: 'pendente', observacao: field(raw, 'observacao|nota|pelo|pela') || '', updatedAt: Date.now() };
      next.receivables.push(item); context.selected = receivableRef(item);
      return plan(f, next, 'Cadastrar ' + item.nome + ' devendo ' + currency(amount) + ', ' + item.data + ', ' + item.observacao + '; sem somar ao saldo');
    }
    return resolve((f.receivables || []).map(receivableRef), raw, async selected => {
      if (selected.module !== 'receivable') return fail('Selecione um recebível.'); context.selected = selected;
      const item = next.receivables!.find(e => e.id === selected.id); if (!item) return fail('Recebível não encontrado.');
      if (payment) {
        const amount = money(n); if (amount === null && !/quit|tudo|resto|total/.test(n)) return ask('Quanto foi recebido?', answer => financeCommands(`${item.nome} me pagou ${answer}`, now).then(r => r!));
        const value = amount ?? item.valorRestante;
        if (!(value > 0) || value > item.valorRestante) return fail('O recebimento deve ser positivo e não pode superar o restante.');
        item.valorRestante = round(item.valorRestante - value); item.status = item.valorRestante ? 'pendente' : 'recebido';
        next.saldoEmConta = round((f.saldoEmConta || 0) + value); item.updatedAt = Date.now();
        return plan(f, next, `Receber ${currency(value)} de ${item.nome}, restante ${currency(item.valorRestante)}; somar ao saldo, que ficará ${currency(next.saldoEmConta)}`);
      }
      const name = field(raw, 'nome|pessoa'); if (name) item.nome = name;
      const amount = field(raw, 'valor|restante'); if (amount) { const value = money(amount); if (value === null || value < 0) return fail('Valor inválido.'); item.valorRestante = value; item.valorTotal = Math.max(item.valorTotal, value); item.status = value ? 'pendente' : 'recebido'; }
      const date = dateValue(raw, now); if (date) item.data = date;
      const note = field(raw, 'observacao|nota'); if (note !== undefined) item.observacao = note;
      item.updatedAt = Date.now(); return plan(f, next, 'Atualizar recebível: ' + receivableRef(item).detail);
    });
  }
  if (!financial && !continuation && !(newExpense.test(n) && /fixa|mensal|reais/.test(n))) return null;
  if (/\b(?:quanto .*deve|quem .*deve|a receber|recebivel|recebiveis|recebidos)\b/.test(n) && !newExpense.test(n)) {
    context.module = 'receivable'; const refs = (f.receivables || []).filter(r => !/pendente/.test(n) || r.valorRestante > 0).map(receivableRef);
    if (/\b(?:ele|ela|dele|dela)\b/.test(n) && context.selected?.module === 'receivable') return { reply: refs.find(r => r.id === context.selected!.id)?.detail || 'Esse recebível não existe mais.' };
    const named = refs.filter(r => n.includes(fold(r.label))); return present(named.length ? named : refs, 'Valores a receber');
  }
  if (/saldo|disponivel|dinheiro/.test(n) && !/contas?|cartao|gastei|pagas/.test(n)) return { reply: `Saldo real ${currency(f.saldoEmConta || 0)}; a receber ${currency((f.receivables || []).reduce((a, r) => a + r.valorRestante, 0))}. A previsão não foi somada ao saldo.` };
  context.module = 'expense'; context.month = month; context.endMonth = periodInfo.end;
  if(periodInfo.end<month)return fail('O fim do intervalo deve ser posterior ao início.');
  const created = newExpense.test(n);
  const deleting = /^(?:exclua|excluir|apague|remova|delete)/.test(n);
  const paying = /^(?:paguei|marque|marca|marcar|deixe|volte|dar baixa)/.test(n) && /pag|pendente|baixa/.test(n);
  if (created || deleting || paying || edit.test(n)) {
    const proceed = async (selected?: Reference): Promise<Outcome> => {
      if(selected?.month&&!periodInfo.explicit){month=selected.month;context.month=month;}
      context.revise = answer => financeCommands(raw + ', ' + answer, now).then(r=>r!);
      const next = structuredClone(f); const old = selected ? next.expenses.find(e => e.id === selected.id) : undefined;
      if (selected && !old) return fail('Essa despesa não existe mais.');
      if (selected) context.selected = selected;
      if (deleting) {
        if (!/somente este mes|so este mes|apenas este mes|deste mes em diante|daqui (?:pra|para) frente|todo o cadastro|tudo|todos os meses/.test(n))
          return ask(`Excluir ${old!.nome}: somente ${month}, deste mês em diante ou todo o cadastro?`, answer => financeCommands(raw + ', ' + answer, now).then(r => r!));
        if (/somente|so este|apenas/.test(n)) old!.mesesExcluidos = [...new Set([...old!.mesesExcluidos, month])];
        else if (/em diante|frente/.test(n)) old!.mesFim = addMonths(month, -1);
        else { next.expenses = next.expenses.filter(e => e.id !== old!.id); for (const key of Object.keys(next.statuses)) if (key.startsWith('status_' + old!.id + '_')) delete next.statuses[key]; }
        return plan(f, next, `Excluir ${old!.nome}: ${/somente|so este|apenas/.test(n) ? 'somente ' + month : /em diante|frente/.test(n) ? month + ' em diante' : 'todo o cadastro'}`);
      }
      if (paying) {
        const projected = getExpensesForMonth(f.expenses, month, f.statuses).find(e => e.id === old!.id);
        if (!projected) return fail('A despesa não existe no mês ' + month);
        const status = /pendente/.test(n) ? 'pendente' : 'pago'; next.statuses[projected.statusKey] = status;
        return plan(f, next, `${old!.nome}: marcar ${status} em ${month}; sem alterar o saldo em conta`);
      }
      const expense: FinanceExpense = old || { id: 'exp_' + crypto.randomUUID(), nome: '', categoria: 'Outros', valor: 0, diaVencimento: null, responsavel: 'Igor', tipo: 'fixo', recorrente: false, parcelaInicial: 1, totalParcelas: 1, mesInicio: month, mesesExcluidos: [], mesFim: null };
      if (created) expense.nome = title(raw, 'despesa|conta|lancamento');
      if (created) expense.nome = expense.nome.replace(/\s+(?:de|por)\s+.+?\s+reais.*$/i,'').replace(/\s+(?:de|por)\s+R\$.*$/i,'');
      const named = field(raw, 'nome|titulo'); if (named) expense.nome = named;
      const requestedOwner=field(raw,'responsavel');
      const owner = requestedOwner ? /mae/.test(fold(requestedOwner))?'Mãe':/igor/.test(fold(requestedOwner))?'Igor':undefined : /minha mae|da mae|responsavel mae/.test(n) ? 'Mãe' : /(?:responsavel|conta d[eo]) igor|so os meus/.test(n) ? 'Igor' : undefined;
      if(requestedOwner&&!owner)return ask('Responsável Igor ou Mãe?',answer=>financeCommands(raw+', responsável '+answer,now).then(r=>r!));
      if (owner) expense.responsavel = owner;
      if (/cartao/.test(n)) expense.tipo = 'cartao'; else if (/conta fixa|fixa|fixo/.test(n)) expense.tipo = 'fixo';
      if (/fixa mensal|fixo mensal|todo mes|mensalmente|recorrente/.test(n)) expense.recorrente = true;
      if (/unica|uma vez|nao recorrente|nao repete/.test(n)) expense.recorrente = false;
      const count = n.match(/\b(?:em )?(\d+) (?:vezes|parcelas)\b/); if (count) { expense.totalParcelas = +count[1]; expense.recorrente = false; }
      const position = n.match(/(?:parcela inicial|parcela|estou na)\s*(\d+|primeira|segunda|terceira|quarta|quinta|sexta|setima|oitava|nona|decima)(?: de (\d+))?/);
      if (position) { expense.parcelaInicial = /^\d/.test(position[1]) ? +position[1] : ['primeira','segunda','terceira','quarta','quinta','sexta','setima','oitava','nona','decima'].indexOf(position[1]) + 1; if (position[2]) expense.totalParcelas = +position[2]; }
      const due = [...n.matchAll(/(?:vencimento(?: para)?(?: dia)?|vence dia|dia)\s+(\d{1,2})\b/g)].at(-1); if (due) expense.diaVencimento = +due[1];
      if (/sem vencimento|sem data/.test(n)) expense.diaVencimento = null;
      const requestedCategory = field(raw, 'categoria');
      const category = requestedCategory ? FINANCE_CATEGORIES.find(c=>fold(c)===fold(requestedCategory)) : FINANCE_CATEGORIES.find(c => new RegExp('\\b' + fold(c) + '\\b').test(n));
      if (requestedCategory && !category) return ask('Qual categoria: ' + FINANCE_CATEGORIES.join(', ') + '?', answer => financeCommands(raw.replace(new RegExp(requestedCategory, 'i'), answer), now).then(r => r!));
      if (category) expense.categoria = category;
      if (periodInfo.explicit && (created || /comec|inicio|inicial/.test(n))) expense.mesInicio = month;
      const amountField = [...n.matchAll(/(?:valor(?: total)?|sao)\s+([^,;]+)/g)].at(-1)?.[1];
      const amountSource = amountField || n.match(/(?:r\$\s*)?[\d.,]+\s*(?:reais|por parcela)/)?.[0] || (created ? n.split(/,|;|dia \d|em \d+ vezes/)[0].replace(/^(?:cadastre|registre|crie|adicione) 1 /,'') : undefined);
      const amount = amountSource ? money(amountSource) : null;
      if (amount !== null && (created || amountField || /por parcela|reais|valor/.test(n))) expense.valor = round(/por parcela|cada parcela/.test(n) ? amount : created && count ? amount / expense.totalParcelas : amount);
      if (!expense.nome) return ask('Qual o nome da despesa?', answer => financeCommands(raw + ', nome ' + answer, now).then(r => r!));
      if (!(expense.valor > 0)) return ask('Qual o valor, total da compra ou de cada parcela?', answer => financeCommands(raw + ', valor ' + answer, now).then(r => r!));
      if (expense.diaVencimento !== null && !(expense.diaVencimento >= 1 && expense.diaVencimento <= 31)) return fail('Vencimento deve ser de 1 a 31, ou sem data.');
      if (expense.totalParcelas < 1 || expense.totalParcelas > 48 || expense.parcelaInicial < 1 || expense.parcelaInicial > expense.totalParcelas) return fail('Parcelas inválidas: inicial deve estar entre 1 e o total, até 48.');
      if (!old) next.expenses.push(expense);
      context.selected = ref(expense, month);
      return plan(f, next, `${old ? 'Atualizar' : 'Cadastrar'} ${ref(expense, expense.mesInicio).detail}, ${expense.recorrente ? 'fixa mensal' : `parcela ${expense.parcelaInicial} de ${expense.totalParcelas}`}; valor por parcela ${currency(expense.valor)}`);
    };
    return created ? proceed() : resolve(f.expenses.map(e => ref(e, month)), raw, proceed);
  }
  const monthKeys: string[] = []; for (let key = month; key <= periodInfo.end && monthKeys.length < 120; key = addMonths(key, 1)) monthKeys.push(key);
  let items = monthKeys.flatMap(key => getExpensesForMonth(f.expenses, key, f.statuses).map(e => ({ e, key })));
  if(/^(?:so |os da |quanto da tudo|quanto e tudo)/.test(n)&&context.results.length&&context.results.every(r=>r.module==='expense'))items=items.filter(x=>context.results.some(r=>r.id===x.e.id&&(!r.month||r.month===x.key)));
  const daily={...parseWhen(raw,now),...dateRange(raw,now)};if(daily.start){daily.date=daily.start;daily.end=daily.end||daily.start;}
  if(daily.date&&/hoje|amanha|dia \d|semana/.test(n))items=items.filter(({e,key})=>{if(!e.diaVencimento)return false;const due=key+'-'+String(Math.min(e.diaVencimento,new Date(+key.slice(0,4),+key.slice(5),0).getDate())).padStart(2,'0');return due>=daily.date&&due<=(daily.end||daily.date);});
  if (/so os meus|so minhas|responsavel igor/.test(n)) items = items.filter(x => x.e.responsavel === 'Igor');
  if (/so .*mae|os da minha mae|contas da minha mae/.test(n)) items = items.filter(x => x.e.responsavel === 'Mãe');
  if (/cartao/.test(n)) items = items.filter(x => x.e.tipo === 'cartao');
  if (/fixas|contas fixas/.test(n)) items = items.filter(x => x.e.tipo === 'fixo');
  if (/pagas|ja paguei/.test(n)) items = items.filter(x => x.e.pago);
  else if (/pendente|a pagar|falta pagar|vencer|vencid|atrasad/.test(n)) items = items.filter(x => !x.e.pago);
  if (/terminam|ultima parcela/.test(n)) items = items.filter(x => x.e.isUltimaParcela);
  const category = FINANCE_CATEGORIES.find(c => n.includes(fold(c))); if (category) items = items.filter(x => x.e.categoria === category);
  const named = f.expenses.filter(e => n.includes(fold(e.nome))); if (named.length) items = items.filter(x => named.some(e => e.id === x.e.id));
  if (/vencid|atrasad/.test(n)) items = items.filter(({ e, key }) => e.diaVencimento && `${key}-${String(Math.min(e.diaVencimento, new Date(+key.slice(0,4), +key.slice(5), 0).getDate())).padStart(2,'0')}` < formatLocalDate(now));
  const total = round(items.reduce((a, x) => a + x.e.valor, 0)); const igor = round(items.filter(x => x.e.responsavel === 'Igor').reduce((a, x) => a + x.e.valor, 0));
  return present(items.map(({ e, key }) => ref(e, key, e.pago)), `Período ${month}${periodInfo.end !== month ? ' até ' + periodInfo.end : ''}${periodInfo.explicit ? '' : ' adotado para a consulta'}; total ${currency(total)}, Igor ${currency(igor)}, Mãe ${currency(total - igor)}`);
}
