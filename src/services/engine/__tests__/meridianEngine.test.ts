import { describe, expect, it } from 'vitest';
import { deduplicateReminderClones, type MeridianSnapshot } from '../../../database/repositories';
import type { CalendarEvent, MeridianBackupPayload, Reminder, ReminderList } from '../../../database/types';
import {
  DEFAULT_FINANCE_DATA,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_USER_PREFERENCES,
} from '../../../database/db';
import { mergeMeridianPayloads } from '../../cloudSync';
import { computeNextRecurrenceDate, formatRecurrenceSummary } from '../../../utils/dates';
import { buildFullMeridianContext } from '../contextBuilder';
import { extractJson, pickBestGroqTextModel } from '../groqLlmService';
import { runMeridianGroqEngine, type MeridianEngineAdapter } from '../intentRouter';
import { resolveListName } from '../listResolver';
import { selectRelevantPdfContext } from '../pdfTextExtractor';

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
    academicSubjects: initial?.academicSubjects || [],
    academicActivities: initial?.academicActivities || [],
    officialCalendarPdf: initial?.officialCalendarPdf ?? null,
    calendarEvents: initial?.calendarEvents || [],
    appLinks: [],
    userPreferences: { ...DEFAULT_USER_PREFERENCES },
    notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
    finance: initial?.finance ? structuredClone(initial.finance) : structuredClone(DEFAULT_FINANCE_DATA),
    trips: initial?.trips ? [...initial.trips] : [],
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

  it('7. Tombstone Last-Write-Wins: lembrete excluído localmente NÃO ressuscita no merge com o Gist', () => {
    const basePayload = (reminders: Reminder[], exportedAt: string): MeridianBackupPayload => ({
      app: 'MERIDIAN_COMMAND_CENTER',
      version: 1,
      exportedAt,
      data: {
        reminders,
        reminderLists: [{ id: 'list-geral', name: 'Geral', updatedAt: 1000, deletedAt: null }],
        academicSubjects: [],
        academicActivities: [],
        calendarEvents: [],
        appLinks: [],
        userPreferences: { ...DEFAULT_USER_PREFERENCES },
        notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
        finance: structuredClone(DEFAULT_FINANCE_DATA),
        trips: [],
      },
    });

    const now = Date.now();
    const remoteOldActive: Reminder = {
      id: 'rem-uuid-1',
      title: 'Shampoo',
      description: '',
      date: '2027-01-01',
      time: '',
      priority: 'Normal',
      listId: 'list-geral',
      recurrence: 'Mensal',
      completed: false,
      completedAt: null,
      createdAt: now - 10_000,
      updatedAt: now - 5_000,
      deletedAt: null,
    };

    const localDeleted: Reminder = {
      ...remoteOldActive,
      updatedAt: now - 1_000,
      deletedAt: now - 1_000,
    };

    const merged = mergeMeridianPayloads(
      basePayload([localDeleted], new Date(now).toISOString()),
      basePayload([remoteOldActive], new Date(now - 4_000).toISOString())
    );

    expect(merged.data.reminders).toHaveLength(1);
    expect(merged.data.reminders[0].deletedAt).toBe(now - 1_000);
    // Itens visíveis na UI (filtrando !deletedAt) = 0
    expect(merged.data.reminders.filter((r) => !r.deletedAt)).toHaveLength(0);
  });

  it('8. Deduplicação de clones criados com <5s de diferença mantém apenas 1 exemplar ativo', () => {
    const baseRem: Reminder = {
      id: 'rem-a',
      title: 'Shampoo e condicionador',
      description: '',
      date: '2027-01-01',
      time: '',
      priority: 'Normal',
      listId: 'list-ch',
      recurrence: 'Mensal',
      completed: false,
      completedAt: null,
      createdAt: 100_000,
      updatedAt: 100_000,
      deletedAt: null,
    };
    const cloneRem: Reminder = {
      ...baseRem,
      id: 'rem-b',
      createdAt: 101_200,
      updatedAt: 101_200,
    };

    const { reminders, tombstonedClones } = deduplicateReminderClones([baseRem, cloneRem], 200_000);
    expect(tombstonedClones).toHaveLength(1);
    expect(reminders.filter((r) => !r.deletedAt)).toHaveLength(1);
    expect(reminders.filter((r) => Boolean(r.deletedAt))).toHaveLength(1);
  });

  it('9. Recorrência quinzenal (um sábado sim, outro não) e personalizada (dias, semanas, meses, anos)', () => {
    // Limpeza geral: Sábado 19/12/2026 -> pula 26/12 -> cai em Sábado 02/01/2027 -> Sábado 16/01/2027
    const biweeklyCfg = { frequency: 'biweekly' as const, interval: 2, weekdays: [6] };
    expect(formatRecurrenceSummary('Quinzenal', biweeklyCfg)).toBe('A cada 2 semanas (Sáb)');
    const next1 = computeNextRecurrenceDate('2026-12-19', 'Quinzenal', biweeklyCfg);
    expect(next1).toBe('2027-01-02');
    const next2 = computeNextRecurrenceDate(next1!, 'Quinzenal', biweeklyCfg);
    expect(next2).toBe('2027-01-16');

    // Personalizada: a cada 3 semanas (Sáb)
    const every3Weeks = { frequency: 'custom' as const, interval: 3, unit: 'weeks' as const, weekdays: [6] };
    expect(computeNextRecurrenceDate('2026-12-19', 'Personalizada', every3Weeks)).toBe('2027-01-09');

    // Personalizada: a cada 2 meses e a cada 2 anos
    expect(
      computeNextRecurrenceDate('2026-12-19', 'Personalizada', {
        frequency: 'custom',
        interval: 2,
        unit: 'months',
        dayOfMonth: 19,
      })
    ).toBe('2027-02-19');
    expect(
      computeNextRecurrenceDate('2026-12-19', 'Personalizada', {
        frequency: 'custom',
        interval: 2,
        unit: 'years',
      })
    ).toBe('2028-12-19');
  });

  it('10. ContextBuilder completo resolve listId->nome, datas relativas, Finanças, PDF acadêmico e Viagem', async () => {
    const today = new Date(2026, 11, 9, 13, 30, 0); // 2026-12-09
    const { state } = createMockHarness({
      reminders: [
        {
          id: 'rem-conta-amanha',
          title: 'Wi-Fi da Vivo',
          description: 'Valor: R$ 100,00',
          date: '2026-12-10',
          time: '',
          priority: 'Alta',
          listId: 'list-contas',
          recurrence: 'Mensal',
          recurrenceConfig: { frequency: 'monthly', dayOfMonth: 10 },
          completed: false,
          completedAt: null,
          createdAt: 1,
          updatedAt: 1,
          deletedAt: null,
        },
      ],
      officialCalendarPdf: {
        id: 'official-academic-calendar',
        filename: 'Calendario_CEAP_2026.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 500,
        data: new ArrayBuffer(8),
        uploadedAt: 1,
        extractedText: '[Página 1]\n18/12/2026 — Encerramento do semestre letivo.\n22/12/2026 — Início do recesso acadêmico.',
      },
      trips: [
        {
          id: 'trip-1',
          title: 'Recife & João Pessoa',
          dateRange: '05 a 14/01/2027',
          quickNotes: 'Hospedagem em Tambauzinho',
          updatedAt: 1,
          days: [
            {
              id: 'd2',
              dayNumber: 2,
              title: 'Chegada em João Pessoa',
              date: '2027-01-06',
              subtitle: 'Tambaú',
              activities: [
                {
                  id: 'a1',
                  timeRange: '20:00',
                  title: 'Jantar na Pizza Mestre',
                  address: 'Cabo Branco',
                  estimatedCost: 'R$ 110,00',
                  notes: '',
                  completed: false,
                  order: 1,
                },
              ],
            },
          ],
        },
      ],
    });

    const built = await buildFullMeridianContext('qual a próxima conta a pagar e quando começa o recesso?', today, {
      snapshot: state,
      pdfDocs: state.officialCalendarPdf ? [state.officialCalendarPdf] : [],
      persistExtractedText: async () => {},
    });

    expect(built.availableReminderLists).toContain('Contas a Pagar');
    expect(built.contextText).toContain('[Lista: Contas a Pagar] Wi-Fi da Vivo');
    expect(built.contextText).toContain('2026-12-10 (AMANHÃ)');
    expect(built.contextText).toContain('22/12/2026 — Início do recesso acadêmico');
    expect(built.contextText).toContain('Jantar na Pizza Mestre');

    // Testa ranking RAG de PDF longo
    const longFiller = 'Texto genérico sem relevância sobre normas administrativas.\n'.repeat(250);
    const ragOut = selectRelevantPdfContext(
      [
        {
          titulo: 'Apostila.pdf',
          texto: `${longFiller}\n[Página 12]\nAporofobia segundo Adela Cortina e seletividade penal em 15/03.\n${longFiller}`,
        },
      ],
      'o que o pdf fala sobre aporofobia?',
      1200
    );
    expect(ragOut).toContain('Aporofobia segundo Adela Cortina');
  });
});
