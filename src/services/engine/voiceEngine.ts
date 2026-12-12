import * as repositories from '../../database/repositories';
import { reminderAction, type Decision } from './actionExecutor';
import { conversationContext, type Turn } from './conversationContext';
import { parseWhen } from './dateTimeParser';
import type { Entities, Outcome, Repo, VoiceEngineResult } from './engineTypes';
import { extractReminder } from './entityExtractor';
import { classify, type Intent } from './intentClassifier';
import { financialPlan } from './intents/finance';
import { clockAnswer, query } from './intents/queries';
import { speech } from './responseGenerator';
import { clean, fold, normalizePtBr, parseMoneyPtBr } from './textNormalizer';

export type { VoiceEngineResult } from './engineTypes';
export { normalizePtBr, parseMoneyPtBr, levenshteinDistance, fuzzyMatchName } from './textNormalizer';

const financeWrites = new Set<Intent>([
  'ATUALIZAR_SALDO',
  'MOVIMENTAR_SALDO',
  'CRIAR_A_RECEBER',
  'RECEBER_DIVIDA',
  'MARCAR_PAGO',
  'LANCAR_CONTA_OU_CARTAO',
]);
const reminderWrites = new Set<Intent>([
  'CREATE_REMINDER',
  'DELETE_REMINDER',
  'EDIT_REMINDER',
  'COMPLETE_REMINDER',
]);
const confirmed = /^(?:sim|confirmo|sim confirmo|pode confirmar|pode executar|confirmar)$/;
const cancel = /^(?:nao|cancelar|cancela|esquece|esqueca|voltar|volta|deixa pra la)$/;

function fill(turn: Turn, raw: string, n: string, e: Entities): boolean {
  const saved = turn.entities;
  switch (turn.slot) {
    case 'choice': {
      const index =
        Number(
          n
            .replace(/^(?:o |a |numero )/, '')
            .replace(/^primeir[oa]$/, '1')
            .replace(/^segund[oa]$/, '2')
            .replace(/^terceir[oa]$/, '3'),
        ) - 1;
      const selected = turn.choices?.[index];
      if (!selected) return false;
      turn.selected = selected;
      break;
    }
    case 'valor': {
      const amount = parseMoneyPtBr(n);
      if (!amount || /-|\b(?:amanha|hoje|daqui|dia|horas?)\b/.test(n)) return false;
      saved.amount = amount;
      break;
    }
    case 'nome':
      if (!/^[\p{L} '-]+$/u.test(raw)) return false;
      saved.person = raw;
      break;
    case 'rename':
    case 'title':
      if (e.date || e.time || e.period) return false;
      saved.title = raw;
      break;
    case 'date':
    case 'time': {
      if (e.invalid || e.end) return false;
      if (/^(?:sem horario|dia todo)$/.test(n)) {
        turn.raw += ' sem horario';
        saved.time = '';
        saved.ambiguous = false;
        saved.period = '';
      } else if (e.period && saved.ambiguous && !e.time) {
        let h = Number(saved.time.slice(0, 2));
        if (e.period !== 'manha') h += 12;
        saved.time = String(h).padStart(2, '0') + saved.time.slice(2);
        saved.ambiguous = false;
      } else {
        if (!e.date && !e.time) return false;
        if (e.date) saved.date = e.date;
        if (e.time) {
          saved.time = e.time;
          saved.ambiguous = e.ambiguous;
          if (saved.period && saved.ambiguous) {
            const h = Number(e.time.slice(0, 2)) + (saved.period === 'manha' ? 0 : 12);
            saved.time = String(h).padStart(2, '0') + e.time.slice(2);
            saved.ambiguous = false;
          }
        }
      }
      saved.invalid = false;
      saved.end = '';
      break;
    }
    default:
      return false;
  }
  turn.slot = undefined;
  return true;
}

export function createVoiceEngine(repo: Repo = repositories, clock = () => new Date(), ttlMs = 60000) {
  const context = conversationContext(ttlMs);
  const history: { summary: string; run: () => Promise<void> }[] = [];
  let busy = false;
  async function process(rawInput: string): Promise<VoiceEngineResult> {
    const raw = clean(rawInput),
      n = normalizePtBr(raw);
    const now = clock();
    const parsed = parseWhen(raw.slice(0, 501), now);
    const match = classify(n.slice(0, 501));
    let turn: Turn = { raw, intent: match.intent, entities: parsed };
    let confidence = match.confidence;
    const result = (o: Outcome, follow = false, confirm = false): VoiceEngineResult => ({
      ...o,
      understoodText: rawInput,
      speechText: speech(o.reply),
      entities: { ...turn.entities },
      intent: turn.intent,
      confidence,
      expectFollowUp: follow,
      needsConfirmation: confirm,
    });
    const error = (reply: string) => result({ reply, isError: true });
    function wait(question: string, next: Turn) {
      context.set(next, +now);
      return result({ reply: question }, true, !!next.proposal);
    }
    function finish(o: Outcome) {
      if (o.undo && o.actionSummary) {
        const undo = o.undo;
        const entry = {
          summary: o.actionSummary,
          async run() {
            if (history.at(-1) !== entry) throw new Error('stale');
            history.pop();
            await undo();
          },
        };
        history.push(entry);
        if (history.length > 10) history.shift();
        o.undo = entry.run;
      }
      return result(o);
    }
    function decide(d: Decision) {
      if ('question' in d) return wait(d.question, d.turn);
      if ('execute' in d) return wait(d.summary + '. Confirma?', { ...turn, proposal: d });
      return finish(d);
    }
    if (busy) return error('Aguarde a conclusão do comando anterior.');
    busy = true;
    try {
      if (/^(?:ajuda|comandos|o que voce sabe fazer|o que posso perguntar|quais comandos|como te usar)$/.test(n))
        return result({ reply: 'Pode falar normalmente: que horas são; resumo de hoje, amanhã ou da semana; próxima tarefa; próximo compromisso; o que falta fazer; lembretes; próximas provas; saldo; contas a vencer; programação da viagem; abrir agenda. Para registrar: me lembre de comprar pão amanhã às nove. Para mudar: conclua, edite ou exclua um lembrete dizendo o título. Se faltar informação, eu pergunto.' });
      const prev = context.take(+now);
      if (!n || n.length > 500) return error('Não entendi o comando.');
      if (cancel.test(n) || (prev && /^nao[, ]/.test(n)))
        return result({ reply: 'Tudo bem. Cancelado.' });
      if (confirmed.test(n)) {
        if (!prev?.proposal) return error('Não há confirmação pendente.');
        turn = prev;
        confidence = 1;
        return finish(await prev.proposal.execute());
      }
      if (/^(?:corrigir|corrija)$/.test(n)) {
        if (prev && financeWrites.has(prev.intent) && prev.entities.amount !== undefined) {
          turn = prev;
          return wait('Qual é o valor correto?', { ...prev, proposal: undefined, slot: 'valor' });
        }
        if (prev && ['CREATE_REMINDER', 'EDIT_REMINDER'].includes(prev.intent)) {
          turn = prev;
          return wait('Para quando seria?', { ...prev, proposal: undefined, slot: 'date' });
        }
        return result({ reply: 'Diga novamente o comando completo.' });
      }
      const fragment =
        /^(?:e )?(?:(?:no|na|de|a|as|da|pela|para|em) )?(?:hoje|amanha|ontem|depois|dia |segunda|terca|quarta|quinta|sexta|sabado|domingo|proxim[ao] (?:mes|semana)|semana|manha|tarde|noite|daqui|meio|meia|\d)/.test(
          n,
        );
      const isTemporalReply =
        fragment && !parsed.remainder.replace(/^(?:e|na|no|em|para|a|de)$/i, '').trim();
      if (
        prev?.slot &&
        (match.intent === 'UNKNOWN' ||
          isTemporalReply ||
          (prev.slot === 'choice' && /^(?:o |a )?segund[oa]$/.test(n)))
      ) {
        turn = prev;
        confidence = 1;
        if (
          /^(?:talvez|ok|nao|sim|apague|exclua|remova|cancele|ignore)\b/.test(n) ||
          !fill(turn, raw, n, parsed)
        )
          return wait('Não entendi a resposta. Pode repetir?', turn);
      } else if (
        prev &&
        !prev.proposal &&
        !prev.slot &&
        isTemporalReply &&
        (parsed.date || parsed.period || parsed.time)
      ) {
        turn.intent = prev.intent;
        turn.raw = prev.raw;
        confidence = 0.95;
        if (
          [
            'GET_TODAY_SUMMARY',
            'GET_TOMORROW_SUMMARY',
            'GET_WEEK_SUMMARY',
            'GET_EVENTS_BY_DATE',
          ].includes(prev.intent)
        )
          turn.intent = parsed.end
            ? 'GET_WEEK_SUMMARY'
            : n === 'e amanha'
              ? 'GET_TOMORROW_SUMMARY'
              : 'GET_EVENTS_BY_DATE';
      } else if (
        match.intent === 'UNKNOWN' &&
        (parsed.date || parsed.period) &&
        /^(?:e |o que tenho|tenho |(?:na |no )?dia )/.test(n)
      ) {
        turn.intent = 'GET_EVENTS_BY_DATE';
        confidence = 0.9;
      }
      const id = turn.intent;
      if (id === 'UNKNOWN' || confidence < 0.75) return error('Não entendi o comando. Pode reformular?');
      if (id === 'NAVIGATE') {
        turn.entities.route = match.route;
        return result({ reply: 'Abrindo.', route: match.route });
      }
      if (id === 'UNDO') {
        const last = history.at(-1);
        if (!last) return error('Não há ação para desfazer.');
        return decide({
          summary: 'Desfazer a ação anterior. ' + last.summary,
          async execute() {
            await last.run();
            return { reply: 'Ação desfeita.', actionSummary: 'Desfazer' };
          },
        });
      }
      if (reminderWrites.has(id)) {
        const data = await repo.loadAllData({ readOnly: true });
        if (turn !== prev && id === 'CREATE_REMINDER')
          turn.entities = extractReminder(raw, now, data.reminderLists);
        if (turn !== prev && id === 'EDIT_REMINDER') {
          const target = raw.split(/ (?:para|pra) /i)[1] || '';
          turn.entities = parseWhen(n.startsWith('renomeie ') ? '' : target, now);
          if (n.startsWith('renomeie ')) turn.entities.title = target;
        }
        return decide(await reminderAction(repo, data, turn));
      }
      if (financeWrites.has(id)) {
        const data = await repo.loadAllData({ readOnly: true });
        const plan = financialPlan(repo, data.finance, id, turn.raw, turn.entities, now);
        if (plan === 'valor' || plan === 'nome')
          return wait(plan === 'valor' ? 'Qual é o valor?' : 'De quem é esse valor a receber?', {
            ...turn,
            slot: plan,
          });
        if (typeof plan === 'string') return error(plan);
        return decide(plan);
      }
      if (parsed.ambiguous && id === 'CHECK_AVAILABILITY')
        return wait('Em qual período do dia?', { ...turn, slot: 'time' });
      if (turn.entities.invalid) return error('Não consegui identificar essa data ou horário.');
      const subject = fold(turn.raw);
      const answer =
        id === 'GET_DAYS_UNTIL' && subject.includes('viagem')
          ? undefined
          : clockAnswer(id, turn.entities, now);
      const reply =
        answer ?? query(id, subject, turn.entities, await repo.loadAllData({ readOnly: true }), now);
      context.set(turn, +now);
      return result({ reply });
    } catch {
      return error('Não consegui concluir o pedido. Confira seus registros antes de tentar novamente.');
    } finally {
      busy = false;
    }
  }
  return { process, reset: context.clear };
}
const engine = createVoiceEngine();
export const processVoiceCommand = engine.process;
export const resetVoiceContext = engine.reset;
