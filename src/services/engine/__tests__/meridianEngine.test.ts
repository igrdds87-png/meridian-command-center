import { describe, expect, it } from 'vitest';
import type { MeridianSnapshot } from '../../../database/repositories';
import type { CalendarEvent, Reminder, ReminderList } from '../../../database/types';
import {
  DEFAULT_FINANCE_DATA,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_USER_PREFERENCES,
} from '../../../database/db';
import { extractJson, pickBestGroqTextModel } from '../groqLlmService';
import { runMeridianGroqEngine, type MeridianEngineAdapter } from '../intentRouter';
import { resolveListName } from '../listResolver';

const FIXED_NOW = new Date(2026, 11, 8, 20, 20, 0); // 2026-12-08

function createMockHarness(initial?: Partial<MeridianSnapshot>) {
  const state: MeridianSnapshot = {
    reminders: initial?.reminders ? [...initial.reminders] : [],
    reminderLists: initial?.reminderLists
      ? [...initial.reminderLists]
      : [
          { id: 'list-ch', name: 'Compras de Higiene', color: 'sage' },
          { id: 'list-contas', name: 'Contas a Pagar', color: 'amber' },
          { id: 'list-geral', name: 'Geral', color: 'graphite', isDefault: true },
        ],
    academicSubjects: [],
    academicActivities: [],
    officialCalendarPdf: null,
    calendarEvents: [],
    appLinks: [],
    userPreferences: { ...DEFAULT_USER_PREFERENCES },
    notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
    finance: structuredClone(DEFAULT_FINANCE_DATA),
    trips: [],
  };

  let seq = 1;
  const adapter: MeridianEngineAdapter = {
    loadAllData: async () => structuredClone(state),
    saveReminder: async (input) => {
      const rec: Reminder = {
        ...input,
        id: input.id || `rem-${seq++}`,
        createdAt: input.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      state.reminders.push(rec);
      return rec;
    },
    deleteReminder: async (id) => {
      state.reminders = state.reminders.filter((r) => r.id !== id);
    },
    toggleReminderCompleted: async (reminder) => {
      const updated: Reminder = { ...reminder, completed: !reminder.completed, completedAt: '2026-12-08' };
      const idx = state.reminders.findIndex((r) => r.id === reminder.id);
      if (idx >= 0) state.reminders[idx] = updated;
      return { updated };
    },
    saveReminderList: async (name, color = 'graphite', id) => {
      const list: ReminderList = { id: id || `list-${seq++}`, name: name.trim(), color };
      state.reminderLists.push(list);
      return list;
    },
    deleteReminderList: async (id) => {
      state.reminderLists = state.reminderLists.filter((l) => l.id !== id);
      return 0;
    },
    saveFinanceData: async (finance) => {
      state.finance = structuredClone(finance);
    },
    saveCalendarEvent: async (input) => {
      const ev: CalendarEvent = {
        ...input,
        id: input.id || `evt-${seq++}`,
        createdAt: input.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      state.calendarEvents.push(ev);
      return ev;
    },
    deleteCalendarEvent: async (id) => {
      state.calendarEvents = state.calendarEvents.filter((e) => e.id !== id);
    },
  };

  return { state, adapter };
}

describe('Plano B: Motor Groq + Fuse.js (Fail-Fast) — A Meridian', () => {
  it('1. Fuse.js evita duplicação de listas ("Compra de Higiene" -> "Compras de Higiene")', () => {
    const existing = ['Compras de Higiene', 'Contas a Pagar', 'Faculdade', 'Geral'];
    expect(resolveListName('Compra de Higiene', existing)).toBe('Compras de Higiene');
    expect(resolveListName('conta a pagar', existing)).toBe('Contas a Pagar');
    expect(resolveListName('compras higiene', existing)).toBe('Compras de Higiene');
    expect(resolveListName('Academia', existing)).toBe('Academia');
  });

  it('2. extractJson remove cercas markdown e recorta objeto JSON com segurança', () => {
    const raw = 'Claro! ```json\n{"acao":"consultar","dados":{},"resposta":"Tudo certo."}\n```';
    expect(JSON.parse(extractJson(raw))).toEqual({
      acao: 'consultar',
      dados: {},
      resposta: 'Tudo certo.',
    });
  });

  it('3. Sem chave Groq configurada, aborta com instrução clara e NÃO grava nada', async () => {
    const { state, adapter } = createMockHarness();
    await expect(
      runMeridianGroqEngine('adicione desodorante todo dia 1 na lista higiene', {
        apiKey: '',
        now: FIXED_NOW,
        adapter,
      })
    ).rejects.toThrow('Configure sua chave gratuita da Groq (console.groq.com)');

    expect(state.reminders).toHaveLength(0);
    expect(state.reminderLists).toHaveLength(3);
  });

  it('4. Executa JSON da Groq para lembrete mensal com Fuse.js sem duplicar lista', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianGroqEngine(
      'Miridia adicione shampoo e condicionador todo dia 1 na lista compra de higiene',
      {
        apiKey: 'gsk_test_key',
        now: FIXED_NOW,
        adapter,
        llmRunner: async () => ({
          acao: 'criar_lembrete',
          dados: {
            titulo: 'Shampoo e condicionador',
            lista: 'Compra de Higiene',
            valor: null,
            dataInicio: '2027-01-01',
            horario: null,
            recorrencia: 'mensal',
            diaDoMes: 1,
            diasSemanaRecorrentes: [],
            recorrenteContinuo: true,
          },
          resposta:
            'Adicionei Shampoo e condicionador na lista Compras de Higiene, com repetição mensal todo dia 1, Senhor Igor.',
        }),
      }
    );

    expect(res.intent).toBe('criar_lembrete');
    expect(state.reminderLists).toHaveLength(3);
    expect(state.reminders).toHaveLength(1);
    expect(state.reminders[0].listId).toBe('list-ch');
    expect(state.reminders[0].title).toBe('Shampoo e condicionador');
    expect(state.reminders[0].diaDoMes).toBe(1);
    expect(state.reminders[0].recorrenteContinuo).toBe(true);
  });

  it('5. Fail-Fast: erro HTTP 401 da Groq bloqueia escrita no IndexedDB', async () => {
    const { state, adapter } = createMockHarness();
    await expect(
      runMeridianGroqEngine('gastei 45 reais no almoço', {
        apiKey: 'gsk_invalid',
        now: FIXED_NOW,
        adapter,
        llmRunner: async () => {
          throw new Error('[ERRO GROQ HTTP 401]: Invalid API Key');
        },
      })
    ).rejects.toThrow('[ERRO GROQ HTTP 401]');

    expect(state.finance.expenses).toHaveLength(0);
  });

  it('6. Autodescoberta Groq filtra áudio/whisper/tts/guard e prioriza llama-3.3 -> llama-4 -> qwen -> llama-3.1-8b-instant', () => {
    const models = [
      'whisper-large-v3',
      'playai-tts',
      'llama-guard-3-8b',
      'llama-3.1-8b-instant',
      'qwen-qwq-32b',
      'llama-3.3-70b-versatile',
    ];
    expect(pickBestGroqTextModel(models)).toBe('llama-3.3-70b-versatile');
    expect(pickBestGroqTextModel(models, 'llama-3.3-70b-versatile')).toBe('qwen-qwq-32b');
    expect(pickBestGroqTextModel(['whisper-large-v3', 'llama-3.1-8b-instant'])).toBe(
      'llama-3.1-8b-instant'
    );
    expect(pickBestGroqTextModel(['whisper-large-v3', 'playai-tts'])).toBeNull();
  });
});
