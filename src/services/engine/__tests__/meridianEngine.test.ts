import { describe, expect, it } from 'vitest';
import type { MeridianSnapshot } from '../../../database/repositories';
import type { CalendarEvent, Reminder, ReminderList } from '../../../database/types';
import {
  DEFAULT_FINANCE_DATA,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_USER_PREFERENCES,
} from '../../../database/db';
import { runMeridianOfflineEngine, type MeridianEngineAdapter } from '../intentRouter';
import { resolveListName } from '../listResolver';
import { normalizeSpokenInput } from '../normalizer';

const FIXED_NOW = new Date(2026, 11, 8, 19, 10, 0); // 2026-12-08 19:10 (Terça-feira)

function createMockHarness(initial?: Partial<MeridianSnapshot>) {
  const state: MeridianSnapshot = {
    reminders: initial?.reminders ? [...initial.reminders] : [],
    reminderLists: initial?.reminderLists
      ? [...initial.reminderLists]
      : [
          { id: 'list-contas', name: 'Contas a Pagar', color: 'amber' },
          { id: 'list-geral', name: 'Geral', color: 'graphite', isDefault: true },
        ],
    academicSubjects: initial?.academicSubjects || [
      {
        id: 'subj-1',
        name: 'Direito Penal II',
        professor: 'Dr. Silva',
        classGroup: 'A',
        schedule: 'Ter 19h',
        semester: '2026.2',
        notes: '',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    academicActivities: initial?.academicActivities || [
      {
        id: 'act-1',
        subjectId: 'subj-1',
        title: 'Prova de Direito Penal II',
        type: 'Prova',
        description: '',
        date: '2026-12-18',
        time: '19:30',
        dueDate: '2026-12-18',
        priority: 'Alta',
        status: 'Não iniciado',
        notes: '',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    officialCalendarPdf: initial?.officialCalendarPdf ?? {
      id: 'official-academic-calendar',
      filename: 'Calendario_Academico_2026.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1200,
      data: new ArrayBuffer(16),
      uploadedAt: 1,
    },
    calendarEvents: initial?.calendarEvents ? [...initial.calendarEvents] : [],
    appLinks: [],
    userPreferences: { ...DEFAULT_USER_PREFERENCES },
    notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
    finance: initial?.finance
      ? structuredClone(initial.finance)
      : {
          ...structuredClone(DEFAULT_FINANCE_DATA),
          incomeConfig: {
            defaults: { salario: 2500, extra: 300 },
            overrides: {},
          },
          expenses: [
            {
              id: 'exp-1',
              nome: 'Internet Fibra',
              categoria: 'Casa',
              valor: 120,
              diaVencimento: 15,
              responsavel: 'Igor',
              tipo: 'fixo',
              recorrente: true,
              parcelaInicial: 1,
              totalParcelas: 1,
              mesInicio: '2026-01',
              mesesExcluidos: [],
              mesFim: null,
            },
          ],
          statuses: {},
        },
    trips: initial?.trips || [
      {
        id: 'trip-ne-2027',
        title: 'Recife & João Pessoa',
        dateRange: '05 a 14 de janeiro de 2027',
        quickNotes: '',
        updatedAt: 1,
        days: [
          {
            id: 'd1',
            dayNumber: 1,
            title: 'Chegada em Recife',
            date: '2027-01-05',
            subtitle: 'Marco Zero',
            activities: [
              {
                id: 'ta-1',
                timeRange: '14:00 - 17:00',
                title: 'Marco Zero e Recife Antigo',
                address: 'Praça Rio Branco',
                estimatedCost: 'R$ 60,00',
                notes: '',
                completed: false,
                order: 1,
              },
            ],
          },
          {
            id: 'd2',
            dayNumber: 2,
            title: 'Chegada em João Pessoa',
            date: '2027-01-06',
            subtitle: 'Tambaú e Cabo Branco',
            activities: [
              {
                id: 'ta-2',
                timeRange: '20:00 - 22:00',
                title: 'Jantar na Pizza Mestre',
                address: 'Av. Cabo Branco',
                estimatedCost: 'R$ 110,00',
                notes: 'Jantar especial',
                completed: false,
                order: 1,
              },
            ],
          },
        ],
      },
    ],
  };

  let seq = 1;
  const adapter: MeridianEngineAdapter = {
    loadAllData: async () => structuredClone(state),
    saveReminder: async (input) => {
      const rec: Reminder = {
        ...input,
        id: input.id || `rem-test-${seq++}`,
        createdAt: input.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      const idx = state.reminders.findIndex((r) => r.id === rec.id);
      if (idx >= 0) state.reminders[idx] = rec;
      else state.reminders.push(rec);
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
      const list: ReminderList = {
        id: id || `list-test-${seq++}`,
        name: name.trim(),
        color,
      };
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
        id: input.id || `evt-test-${seq++}`,
        createdAt: input.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      state.calendarEvents.push(ev);
      return ev;
    },
    deleteCalendarEvent: async (id) => {
      state.calendarEvents = state.calendarEvents.filter((e) => e.id !== id);
    },
    extractPdfText: async () =>
      'Página 1: Calendário Acadêmico 2026. O recesso acadêmico inicia em 22/12/2026. Página 2: Seminário sobre aporofobia e seletividade penal segundo Adela Cortina.',
  };

  return { state, adapter };
}

describe('Motor Offline Determinístico — A Meridian', () => {
  it('1. Caso de referência: shampoo e condicionador mensal todo dia 1 na lista Compras de Higiene', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'adicionar shampoo e condicionador no dia 1 de cada mês para se repetir todos os meses na lista de compras de higiene',
      { now: FIXED_NOW, adapter }
    );

    expect(res.intent).toBe('create_reminder');
    expect(state.reminders).toHaveLength(1);
    const rem = state.reminders[0];
    expect(rem.title).toBe('Shampoo e condicionador');
    expect(rem.diaDoMes).toBe(1);
    expect(rem.recurrence).toBe('Mensal');
    expect(rem.recurrenceConfig?.frequency).toBe('monthly');
    expect(rem.recurrenceConfig?.dayOfMonth).toBe(1);
    expect(rem.recorrenteContinuo).toBe(true);
    expect(rem.date).toBe('2027-01-01');

    const createdList = state.reminderLists.find((l) => l.id === rem.listId);
    expect(createdList?.name).toBe('Compras de Higiene');
    expect(res.reply).toContain('Shampoo e condicionador');
    expect(res.reply).toContain('Compras de Higiene');
    expect(res.reply).toContain('01/01/2027');
    expect(res.reply).not.toContain('**');
  });

  it('2. Desodorante todo dia 1 a cada mês na lista Higiene', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'adiciona desodorante todo dia 1 a cada mês na lista higiene',
      { now: FIXED_NOW, adapter }
    );

    const rem = state.reminders[0];
    expect(rem.title).toBe('Desodorante');
    expect(rem.diaDoMes).toBe(1);
    expect(rem.recurrence).toBe('Mensal');
    expect(rem.recorrenteContinuo).toBe(true);
    expect(rem.date).toBe('2027-01-01');
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Higiene');
    expect(res.reply).toContain('Desodorante');
  });

  it('3. Lavar o cabelo toda segunda e quinta na lista Higiene (recorrência semanal)', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'lembra de lavar o cabelo toda segunda e quinta na lista higiene',
      { now: FIXED_NOW, adapter }
    );

    const rem = state.reminders[0];
    expect(rem.title).toBe('Lavar o cabelo');
    expect(rem.recurrence).toBe('Semanal');
    expect(rem.recorrenteContinuo).toBe(true);
    expect(rem.diasSemanaRecorrentes).toEqual([1, 4]);
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Higiene');
    expect(res.reply).toContain('Lavar o cabelo');
  });

  it('4. Lembrete sem lista explícita salva em Geral (jamais em Contas a Pagar)', async () => {
    const { state, adapter } = createMockHarness();
    await runMeridianOfflineEngine('cria um lembrete pagar fatura dia 15', {
      now: FIXED_NOW,
      adapter,
    });

    const rem = state.reminders[0];
    expect(rem.title).toBe('Fatura');
    expect(rem.date).toBe('2026-12-15');
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Geral');
  });

  it('5. Normalização de voz com vocativos, ruídos e ordinais ("ei meridian, dia primeiro")', () => {
    const norm = normalizeSpokenInput('Ei Meridian, por favor adiciona desodorante dia primeiro pra mim');
    expect(norm.cleaned).toBe('adiciona desodorante dia 1');
  });

  it('6. Despesa com reais e centavos e categoria inferida (Alimentação)', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('gastei 48 reais e 50 centavos no almoço hoje', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('create_expense');
    const added = state.finance.expenses[state.finance.expenses.length - 1];
    expect(added.valor).toBe(48.5);
    expect(added.categoria).toBe('Alimentação');
    expect(added.nome).toBe('Almoço');
    expect(res.reply).toContain('48,50');
  });

  it('7. Despesa parcelada no cartão ("comprei tênis 300 reais em 3x")', async () => {
    const { state, adapter } = createMockHarness();
    await runMeridianOfflineEngine('comprei tênis 300 reais em 3x', {
      now: FIXED_NOW,
      adapter,
    });

    const added = state.finance.expenses[state.finance.expenses.length - 1];
    expect(added.totalParcelas).toBe(3);
    expect(added.valor).toBe(100);
    expect(added.tipo).toBe('cartao');
    expect(added.nome).toBe('Tênis');
  });

  it('8. Receita ("recebi 1200 reais de bolsa")', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('recebi 1200 reais de bolsa', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('create_income');
    expect(state.finance.incomeConfig.overrides['2026-12']?.extra).toBe(1500);
    expect(res.reply).toContain('1.200,00');
  });

  it('9. Criar compromisso na Agenda ("marca reunião com orientador amanhã às 10h")', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('marca reunião com orientador amanhã às 10h', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('create_agenda_event');
    expect(state.calendarEvents).toHaveLength(1);
    const ev = state.calendarEvents[0];
    expect(ev.title).toBe('Reunião com orientador');
    expect(ev.date).toBe('2026-12-09');
    expect(ev.startTime).toBe('10:00');
    expect(ev.category).toBe('Reunião');
  });

  it('10. Concluir lembrete por busca aproximada ("marca desodorante como feito")', async () => {
    const { state, adapter } = createMockHarness({
      reminders: [
        {
          id: 'rem-1',
          title: 'Desodorante',
          description: '',
          date: '2026-12-08',
          time: '',
          priority: 'Normal',
          listId: 'list-geral',
          recurrence: 'Nenhuma',
          completed: false,
          completedAt: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    const res = await runMeridianOfflineEngine('marca desodorante como feito', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('complete_reminder');
    expect(state.reminders[0].completed).toBe(true);
  });

  it('11. Consulta de lembretes atrasados ("o que tá atrasado")', async () => {
    const { adapter } = createMockHarness({
      reminders: [
        {
          id: 'rem-old',
          title: 'Entregar documento',
          description: '',
          date: '2026-12-05',
          time: '',
          priority: 'Alta',
          listId: 'list-geral',
          recurrence: 'Nenhuma',
          completed: false,
          completedAt: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    const res = await runMeridianOfflineEngine('o que tá atrasado', {
      now: FIXED_NOW,
      adapter,
    });
    expect(res.intent).toBe('query_reminders_overdue');
    expect(res.reply).toContain('Entregar documento');
  });

  it('12. Consulta de saldo financeiro ("quanto tenho de saldo")', async () => {
    const { adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('quanto tenho de saldo', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('query_finance_summary');
    expect(res.reply).toContain('2.680,00');
    expect(res.reply).toContain('Senhor Igor');
  });

  it('13. Consulta da agenda de hoje ("o que tenho na agenda hoje")', async () => {
    const { adapter } = createMockHarness({
      calendarEvents: [
        {
          id: 'ev-1',
          title: 'Audiência de Conciliação',
          description: '',
          date: '2026-12-08',
          startTime: '14:30',
          endTime: '',
          allDay: false,
          location: 'SEJUSC',
          category: 'Audiência',
          notes: '',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    const res = await runMeridianOfflineEngine('o que tenho na agenda hoje', {
      now: FIXED_NOW,
      adapter,
    });
    expect(res.intent).toBe('query_agenda_today');
    expect(res.reply).toContain('Audiência de Conciliação');
    expect(res.reply).toContain('14:30');
  });

  it('14. Busca acadêmica inteligente dentro do PDF ("busca nos PDFs sobre aporofobia")', async () => {
    const { adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('busca nos PDFs sobre aporofobia', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('query_academic_pdf');
    expect(res.reply).toContain('aporofobia');
    expect(res.reply).toContain('Adela Cortina');
  });

  it('15. Consulta de próxima prova na Faculdade ("quando é a próxima prova")', async () => {
    const { adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('quando é a próxima prova', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('query_academic_exams');
    expect(res.reply).toContain('Prova de Direito Penal II');
    expect(res.reply).toContain('18/12/2026');
  });

  it('16. Consulta de roteiro de viagem por dia ("onde vamos jantar no dia 2 da viagem")', async () => {
    const { adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('onde vamos jantar no dia 2 da viagem', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('query_trip_dining');
    expect(res.reply).toContain('Pizza Mestre');
  });

  it('17. Briefing consolidado ("resumo do dia") sem ruído Markdown ou mensagens de API', async () => {
    const { adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('resumo do dia', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('briefing');
    expect(res.reply).toContain('Senhor Igor');
    expect(res.reply).not.toContain('**');
    expect(res.reply).not.toContain('Modo local offline');
    expect(res.reply).not.toContain('404');
    expect(res.reply).not.toContain('429');
  });

  it('18. Repetição de fala por voz ("colocar para colocar shampoo e condicionador no dia um todo mês na lista de compras de higiene")', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'colocar para colocar shampoo e condicionador no dia um todo mês na lista de compras de higiene',
      { now: FIXED_NOW, adapter }
    );

    expect(res.intent).toBe('create_reminder');
    const rem = state.reminders[0];
    expect(rem.title).toBe('Shampoo e condicionador');
    expect(rem.diaDoMes).toBe(1);
    expect(rem.recurrence).toBe('Mensal');
    expect(rem.recorrenteContinuo).toBe(true);
    expect(rem.date).toBe('2027-01-01');
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Compras de Higiene');
  });

  it('19. Ordem invertida com lista no início ("na lista de compras de higiene coloca shampoo e condicionador no dia primeiro a cada mês")', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'na lista de compras de higiene coloca shampoo e condicionador no dia primeiro a cada mês',
      { now: FIXED_NOW, adapter }
    );

    expect(res.intent).toBe('create_reminder');
    const rem = state.reminders[0];
    expect(rem.title).toBe('Shampoo e condicionador');
    expect(rem.diaDoMes).toBe(1);
    expect(rem.recurrence).toBe('Mensal');
    expect(rem.recorrenteContinuo).toBe(true);
    expect(rem.date).toBe('2027-01-01');
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Compras de Higiene');
  });

  it('20. Auto-correção de fala com marcador explícito de título + valor + meses repetitivos', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'crie um lembrete lá na lista contas a pagar com o título compra no título Wi-Fi da Vivo no valor de R$ 100 para pagar todo dia 15 e os meses repetitivos assim da mesma forma',
      { now: FIXED_NOW, adapter }
    );

    expect(res.intent).toBe('create_reminder');
    const rem = state.reminders[0];
    expect(rem.title).toBe('Wi-Fi da Vivo');
    expect(rem.description).toContain('100,00');
    expect(rem.diaDoMes).toBe(15);
    expect(rem.recurrence).toBe('Mensal');
    expect(rem.recorrenteContinuo).toBe(true);
    expect(rem.date).toBe('2026-12-15');
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Contas a Pagar');
    expect(res.reply).toContain('Wi-Fi da Vivo');
    expect(res.reply).toContain('100,00');
  });

  it('21. Lembrete urgente com data por extenso ("dia 10 de janeiro") e horário ("às 14h")', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'lembrete urgente pagar IPVA dia 10 de janeiro às 14h na lista contas a pagar',
      { now: FIXED_NOW, adapter }
    );

    expect(res.intent).toBe('create_reminder');
    const rem = state.reminders[0];
    expect(rem.title).toBe('IPVA');
    expect(rem.priority).toBe('Alta');
    expect(rem.date).toBe('2027-01-10');
    expect(rem.time).toBe('14:00');
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Contas a Pagar');
  });

  it('22. Despesa de ontem em Contas Fixas ("paguei R$ 119,90 na internet vivo ontem")', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine('paguei R$ 119,90 na internet vivo ontem', {
      now: FIXED_NOW,
      adapter,
    });

    expect(res.intent).toBe('create_expense');
    const added = state.finance.expenses[state.finance.expenses.length - 1];
    expect(added.valor).toBe(119.9);
    expect(added.categoria).toBe('Contas Fixas');
    expect(added.diaVencimento).toBe(7);
  });

  it('23. Imperativo + erro de microfone ("ou lembrete") + subjuntivo ("que se repita nos outros meses na mesma data")', async () => {
    const { state, adapter } = createMockHarness();
    const res = await runMeridianOfflineEngine(
      'Adicione ou lembrete para comprar shampoo e condicionador e que se repita nos outros meses na mesma data na lista compras de higiene dia 1',
      { now: FIXED_NOW, adapter }
    );

    expect(res.intent).toBe('create_reminder');
    const rem = state.reminders[0];
    expect(rem.title).toBe('Shampoo e condicionador');
    expect(rem.diaDoMes).toBe(1);
    expect(rem.recurrence).toBe('Mensal');
    expect(rem.recorrenteContinuo).toBe(true);
    expect(rem.date).toBe('2027-01-01');
    const list = state.reminderLists.find((l) => l.id === rem.listId);
    expect(list?.name).toBe('Compras de Higiene');
  });

  it('24. Blindagem Fuse.js: vincula "Compra de Higiene" e "Conta a Pagar" sem duplicar listas', () => {
    const existing = ['Compras de Higiene', 'Contas a Pagar', 'Faculdade', 'Geral'];
    expect(resolveListName('Compra de Higiene', existing)).toBe('Compras de Higiene');
    expect(resolveListName('conta a pagar', existing)).toBe('Contas a Pagar');
    expect(resolveListName('compras higiene', existing)).toBe('Compras de Higiene');
    expect(resolveListName('Academia e Saúde', existing)).toBe('Academia e Saúde');
  });

  it('25. Execução via WebLLM JSON mockado + Fuse.js + fallback discreto quando WebGPU indisponível', async () => {
    const { state, adapter } = createMockHarness({
      reminderLists: [
        { id: 'list-ch', name: 'Compras de Higiene', color: 'sage' },
        { id: 'list-geral', name: 'Geral', color: 'graphite', isDefault: true },
      ],
    });

    const llmRes = await runMeridianOfflineEngine(
      'Miridia adicione um lembrete para comprar shampoo e condicionador todo dia 1 na lista compra de higiene que se repita nos outros meses',
      {
        now: FIXED_NOW,
        adapter,
        useLocalLlm: true,
        llmRunner: async () => ({
          parsed: {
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
          },
        }),
      }
    );

    expect(llmRes.intent).toBe('create_reminder');
    expect(state.reminderLists).toHaveLength(2); // Não duplicou "Compra de Higiene"!
    expect(state.reminders[0].listId).toBe('list-ch');
    expect(state.reminders[0].title).toBe('Shampoo e condicionador');
    expect(state.reminders[0].diaDoMes).toBe(1);

    // Fallback quando WebGPU está indisponível
    const fbRes = await runMeridianOfflineEngine('quanto tenho de saldo', {
      now: FIXED_NOW,
      adapter,
      useLocalLlm: true,
      llmRunner: async () => ({
        parsed: null,
        fallbackNotice: 'WebGPU indisponível neste dispositivo — usando motor rápido local',
      }),
    });
    expect(fbRes.intent).toBe('query_finance_summary');
    expect(fbRes.fallbackNotice).toBe('WebGPU indisponível neste dispositivo — usando motor rápido local');
  });
});
