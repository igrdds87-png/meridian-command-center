import type { MeridianSnapshot } from '../../database/repositories';
import type { Reminder } from '../../database/types';
import type { Turn } from './conversationContext';
import type { Outcome, Proposal, Repo } from './engineTypes';
import { targetName } from './entityExtractor';
import { persona, when } from './responseGenerator';
import { fold } from './textNormalizer';

type Prompt = { question: string; turn: Turn };
export type Decision = Prompt | Proposal | Outcome;
const fail = (reply: string) => ({ reply, isError: true });
const same = (a: Reminder | undefined, b: Reminder) => JSON.stringify(a) === JSON.stringify(b);
export async function reminderAction(repo: Repo, data: MeridianSnapshot, t: Turn): Promise<Decision> {
  const { intent, entities: e } = t;
  const prompt = (slot: Turn['slot'], question: string) => ({ question, turn: { ...t, slot } });
  const current = async (id: string) =>
    (await repo.loadAllData({ readOnly: true })).reminders.find((r) => r.id === id);
  async function guard(r: Reminder) {
    if (!same(await current(r.id), r)) throw new Error('stale');
  }
  const askDate = () => prompt('date', 'Para quando, ' + persona.address + '?');
  if (e.invalid || e.end)
    return prompt('date', 'Não consegui identificar uma data e hora precisas. Para quando seria?');
  if (intent === 'CREATE_REMINDER') {
    if (e.listId === '') return fail('Não encontrei essa lista.');
    if (!e.title) return prompt('title', 'Do que devo lembrar?');
    if (!e.date) return askDate();
    if (!e.time && !/sem horario|dia todo/.test(fold(t.raw))) return prompt('time', 'Em qual horário?');
    if (e.ambiguous) return prompt('time', 'Em qual período do dia?');
    const list =
      data.reminderLists.find((l) => l.id === e.listId) ??
      data.reminderLists.find((l) => l.isDefault) ??
      data.reminderLists.find((l) => fold(l.name) === 'geral') ??
      (await repo.saveReminderList('Geral', 'graphite'));
    if (
      data.reminders.some(
        (r) =>
          !r.completed &&
          r.listId === list.id &&
          r.date === e.date &&
          fold(r.title) === fold(e.title!) &&
          r.time === e.time,
      )
    )
      return fail('Esse lembrete já está registrado.');
    const r = await repo.saveReminder({
      title: e.title,
      description: '',
      date: e.date,
      time: e.time,
      priority: 'Normal',
      listId: list.id,
      recurrence: 'Nenhuma',
      completed: false,
      completedAt: null,
    });
    if (data.reminders.some((old) => old.id === r.id) || r.time !== e.time)
      return fail('Já existe um lembrete semelhante. Confira a lista.');
    return {
      reply: 'Perfeitamente. Lembrete registrado para ' + when(r.date, r.time) + '.',
      actionSummary: 'Lembrete ' + r.title,
      undo: async () => {
        await guard(r);
        await repo.deleteReminder(r.id);
      },
    };
  }
  const rename = /^renomeie/.test(fold(t.raw));
  const name = targetName(intent === 'EDIT_REMINDER' ? t.raw.split(/ (?:para|pra) /i)[0] : t.raw);
  const target = fold(intent === 'EDIT_REMINDER' ? name : targetName(e.remainder));
  const matches = data.reminders.filter(
    (r) =>
      !r.completed &&
      !r.deletedAt &&
      (t.selected
        ? r.id === t.selected
        : (!target || fold(r.title) === target) &&
          (intent === 'EDIT_REMINDER' ||
            ((!e.date || r.date === e.date) && (!e.time || r.time === e.time)))),
  );
  if (!matches.length) return fail('Não encontrei um lembrete pendente correspondente.');
  if (matches.length > 1 || (!target && !t.selected && !e.date)) {
    t.choices = matches.map((r) => r.id);
    return prompt(
      'choice',
      'Qual lembrete? ' +
        matches.map((r, i) => i + 1 + ', ' + r.title + ', ' + when(r.date, r.time)).join('. '),
    );
  }
  const old = matches[0];
  t.selected = old.id;
  const label = old.title + ', ' + when(old.date, old.time);
  if (intent === 'DELETE_REMINDER')
    return {
      summary: 'Excluir o lembrete ' + label,
      async execute() {
        await guard(old);
        await repo.deleteReminder(old.id);
        return {
          reply: 'Lembrete excluído.',
          actionSummary: 'Excluir ' + old.title,
          undo: async () => {
            if (await current(old.id)) throw new Error('stale');
            await repo.saveReminder({ ...old, deletedAt: null });
          },
        };
      },
    };
  if (intent === 'EDIT_REMINDER') {
    if (rename && !e.title) return prompt('rename', 'Qual é o novo título?');
    if (!rename && !e.date && !e.time) return askDate();
    if (e.ambiguous || (e.period && !e.time)) return prompt('time', 'Em qual horário exatamente?');
    const updated = {
      ...old,
      title: e.title || old.title,
      date: e.date || old.date,
      time: e.time || old.time,
    };
    return {
      summary: 'Alterar ' + label + ' para ' + updated.title + ', ' + when(updated.date, updated.time),
      async execute() {
        await guard(old);
        const saved = await repo.saveReminder(updated);
        return {
          reply: 'Lembrete atualizado.',
          actionSummary: 'Alterar ' + old.title,
          undo: async () => {
            await guard(saved);
            await repo.saveReminder(old);
          },
        };
      },
    };
  }
  const complete = {
    summary: 'Concluir ' + label,
    async execute() {
      await guard(old);
      const { updated, spawned } = await repo.toggleReminderCompleted(old);
      return {
        reply: 'Lembrete concluído.',
        actionSummary: 'Concluir ' + old.title,
        undo: spawned
          ? undefined
          : async () => {
              await guard(updated);
              await repo.saveReminder(old);
            },
      };
    },
  };
  return t.choices || !target ? complete : complete.execute();
}
