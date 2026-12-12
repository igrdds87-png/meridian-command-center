import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckSquare,
  ChevronRight,
  FolderPlus,
  Inbox,
  Plus,
  Repeat,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BackButton } from '../../components/BackButton';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import {
  deleteReminder,
  deleteReminderList,
  saveReminder,
  saveReminderList,
  toggleReminderCompleted,
} from '../../database/repositories';
import type {
  ListAccentColor,
  PriorityLevel,
  RecurrenceConfig,
  RecurrenceFrequency,
  RecurrenceRule,
  RecurrenceUnit,
  Reminder,
  ReminderList,
} from '../../database/types';
import {
  WEEKDAYS_SHORT,
  computeNextRecurrenceDate,
  formatFullDatePtBr,
  formatRecurrenceSummary,
  formatShortDatePtBr,
  getTodayStr,
  isDateOverdue,
  isValidDateStr,
  normalizeRecurrenceConfig,
} from '../../utils/dates';

const PRIORITIES: PriorityLevel[] = ['Baixa', 'Normal', 'Alta'];

const LIST_COLORS: Array<{ id: ListAccentColor; label: string; dot: string }> = [
  { id: 'graphite', label: 'Grafite', dot: '#525866' },
  { id: 'slate', label: 'Azul Ardósia', dot: '#476A8A' },
  { id: 'sage', label: 'Verde Fosco', dot: '#3D7A5A' },
  { id: 'amber', label: 'Âmbar Fosco', dot: '#B07D3A' },
  { id: 'rose', label: 'Rosa Fosco', dot: '#A65462' },
  { id: 'plum', label: 'Roxo Fosco', dot: '#735B8C' },
];

function getListColorDot(color?: ListAccentColor): string {
  return LIST_COLORS.find((c) => c.id === color)?.dot || '#525866';
}

function frequencyToRuleLabel(freq: RecurrenceFrequency): RecurrenceRule {
  switch (freq) {
    case 'daily':
      return 'Diária';
    case 'weekly':
      return 'Semanal';
    case 'biweekly':
      return 'Quinzenal';
    case 'monthly':
      return 'Mensal';
    case 'yearly':
      return 'Anual';
    case 'custom':
      return 'Personalizada';
    default:
      return 'Nenhuma';
  }
}

type ActiveListView = null | { kind: 'smart'; id: 'hoje' | 'todos' } | { kind: 'list'; id: string };

export function RemindersPage() {
  const { data, refreshData, showToast, quickCreateTarget, quickCreateDate, consumeQuickCreate } = useApp();

  const [activeView, setActiveView] = useState<ActiveListView>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  // Modal Lembrete
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [form, setForm] = useState({
    title: '',
    description: '',
    date: '',
    time: '',
    priority: 'Normal' as PriorityLevel,
    listId: '',
    frequency: 'none' as RecurrenceFrequency,
    weekdays: [] as number[],
    customInterval: 2,
    customUnit: 'weeks' as RecurrenceUnit,
  });
  const [formError, setFormError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<Reminder | null>(null);

  // Modal Nova Lista
  const [listModalOpen, setListModalOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListColor, setNewListColor] = useState<ListAccentColor>('graphite');
  const [confirmDeleteList, setConfirmDeleteList] = useState<ReminderList | null>(null);

  const today = getTodayStr();

  const listMap = useMemo(() => {
    const m = new Map<string, ReminderList>();
    for (const l of data.reminderLists) m.set(l.id, l);
    return m;
  }, [data.reminderLists]);

  const counts = useMemo(() => {
    let todayCount = 0;
    let totalActive = 0;
    let totalOverdue = 0;
    const byList = new Map<string, number>();
    const overdueByList = new Map<string, number>();

    for (const r of data.reminders) {
      if (r.completed) continue;
      totalActive += 1;
      if (r.date === today) todayCount += 1;
      if (r.listId) {
        byList.set(r.listId, (byList.get(r.listId) || 0) + 1);
      }
      if (r.date && isDateOverdue(r.date, r.time)) {
        totalOverdue += 1;
        if (r.listId) {
          overdueByList.set(r.listId, (overdueByList.get(r.listId) || 0) + 1);
        }
      }
    }
    return { todayCount, totalActive, totalOverdue, byList, overdueByList };
  }, [data.reminders, today]);

  const openNewReminder = (prefillDate?: string, prefillListId?: string) => {
    const defaultListId =
      prefillListId ??
      (activeView?.kind === 'list' ? activeView.id : data.reminderLists[0]?.id || '');
    setEditing(null);
    setForm({
      title: '',
      description: '',
      date: prefillDate ?? (activeView?.kind === 'smart' && activeView.id === 'hoje' ? today : ''),
      time: '',
      priority: 'Normal',
      listId: defaultListId,
      frequency: 'none',
      weekdays: [],
      customInterval: 2,
      customUnit: 'days',
    });
    setFormError('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (quickCreateTarget === 'reminder') {
      const targetDate = quickCreateDate;
      consumeQuickCreate();
      openNewReminder(targetDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreateTarget]);

  const openEditReminder = (rem: Reminder) => {
    const cfg = normalizeRecurrenceConfig(rem.recurrence, rem.recurrenceConfig);
    setEditing(rem);
    setForm({
      title: rem.title,
      description: rem.description,
      date: rem.date,
      time: rem.time,
      priority: rem.priority,
      listId: rem.listId,
      frequency: cfg.frequency,
      weekdays: cfg.weekdays || [],
      customInterval: cfg.interval || 2,
      customUnit: cfg.unit || 'days',
    });
    setFormError('');
    setModalOpen(true);
  };

  const toggleWeekday = (dow: number) => {
    setForm((f) => {
      const exists = f.weekdays.includes(dow);
      return {
        ...f,
        weekdays: exists ? f.weekdays.filter((d) => d !== dow) : [...f.weekdays, dow].sort((a, b) => a - b),
      };
    });
  };

  const savingReminderRef = useRef(false);

  const handleSaveReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingReminderRef.current) return;
    if (!form.title.trim()) {
      setFormError('Informe o título do lembrete.');
      return;
    }
    if (form.date && !isValidDateStr(form.date)) {
      setFormError('Data inválida.');
      return;
    }

    savingReminderRef.current = true;
    try {
      const resolvedDate = form.date || (form.frequency !== 'none' ? getTodayStr() : '');
      const monthlyDay =
        (form.frequency === 'monthly' ||
          (form.frequency === 'custom' && form.customUnit === 'months')) &&
        resolvedDate
          ? (editing?.date === resolvedDate ? editing.recurrenceConfig?.dayOfMonth || editing.diaDoMes : undefined) || Number(resolvedDate.split('-')[2]) || 1
          : undefined;

      const recurrenceConfig: RecurrenceConfig =
        form.frequency === 'weekly'
          ? { frequency: 'weekly', interval: 1, weekdays: form.weekdays }
          : form.frequency === 'biweekly'
            ? { frequency: 'biweekly', interval: 2, weekdays: form.weekdays }
            : form.frequency === 'monthly'
              ? { frequency: 'monthly', ...(monthlyDay ? { dayOfMonth: monthlyDay } : {}) }
              : form.frequency === 'custom'
                ? {
                    frequency: 'custom',
                    interval: Math.max(1, Math.trunc(form.customInterval || 1)),
                    unit: form.customUnit,
                    ...(form.customUnit === 'weeks' && form.weekdays.length > 0
                      ? { weekdays: form.weekdays }
                      : {}),
                    ...(form.customUnit === 'months' && monthlyDay
                      ? { dayOfMonth: monthlyDay }
                      : {}),
                  }
                : { frequency: form.frequency };

      const hasWeekdays =
        (form.frequency === 'weekly' ||
          form.frequency === 'biweekly' ||
          (form.frequency === 'custom' && form.customUnit === 'weeks')) &&
        form.weekdays.length > 0;

      await saveReminder({
        ...editing,
        id: editing?.id,
        createdAt: editing?.createdAt,
        title: form.title.trim(),
        description: form.description.trim(),
        date: resolvedDate,
        time: form.time,
        priority: form.priority,
        listId: form.listId,
        recurrence: frequencyToRuleLabel(form.frequency),
        recurrenceConfig: { ...editing?.recurrenceConfig, ...recurrenceConfig },
        ...(monthlyDay ? { diaDoMes: monthlyDay } : {}),
        ...(hasWeekdays ? { diasSemanaRecorrentes: form.weekdays } : {}),
        ...(form.frequency !== 'none' ? { recorrenteContinuo: true } : {}),
        completed: editing?.completed || false,
        completedAt: editing?.completedAt || null,
      });
      await refreshData();
      setModalOpen(false);
      showToast(editing ? 'Lembrete atualizado.' : 'Lembrete adicionado.', 'success');
    } finally {
      savingReminderRef.current = false;
    }
  };

  const handleToggle = async (rem: Reminder) => {
    const res = await toggleReminderCompleted(rem);
    await refreshData();
    if (res.spawned) {
      showToast(
        `Concluído! Próxima repetição agendada para ${formatShortDatePtBr(res.spawned.date)}.`,
        'success'
      );
    }
  };

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListName.trim()) return;
    await saveReminderList(newListName.trim(), newListColor);
    await refreshData();
    setNewListName('');
    setNewListColor('graphite');
    setListModalOpen(false);
    showToast('Nova lista criada.', 'success');
  };

  const currentListObj = activeView?.kind === 'list' ? listMap.get(activeView.id) || null : null;

  const confirmDeleteListItemCount = useMemo(() => {
    if (!confirmDeleteList) return 0;
    return data.reminders.filter((r) => r.listId === confirmDeleteList.id).length;
  }, [confirmDeleteList, data.reminders]);

  const { activeItems, completedItems } = useMemo(() => {
    if (!activeView) return { activeItems: [] as Reminder[], completedItems: [] as Reminder[] };

    const matching = data.reminders.filter((r) => {
      if (activeView.kind === 'smart') {
        if (activeView.id === 'hoje') return r.date === today;
        return true;
      }
      return r.listId === activeView.id;
    });

    const sortFn = (a: Reminder, b: Reminder) => {
      const overdueA = Boolean(a.date && isDateOverdue(a.date, a.time));
      const overdueB = Boolean(b.date && isDateOverdue(b.date, b.time));
      if (overdueA !== overdueB) return overdueA ? -1 : 1;
      const da = a.date || '9999-99-99';
      const db = b.date || '9999-99-99';
      if (da !== db) return da < db ? -1 : 1;
      return (a.time || '99:99').localeCompare(b.time || '99:99');
    };

    return {
      activeItems: matching.filter((r) => !r.completed).sort(sortFn),
      completedItems: matching.filter((r) => r.completed).sort((a, b) => b.updatedAt - a.updatedAt),
    };
  }, [activeView, data.reminders, today]);

  const renderReminderRow = (rem: Reminder) => {
    const overdue = !rem.completed && Boolean(rem.date && isDateOverdue(rem.date, rem.time));
    const recLabel = formatRecurrenceSummary(rem.recurrence, rem.recurrenceConfig);
    const hasRec = recLabel !== 'Não repetir';
    const listObj = rem.listId ? listMap.get(rem.listId) : null;

    return (
      <div
        key={rem.id}
        className={`card-interactive ${overdue ? 'item-overdue' : ''}`}
        style={{
          padding: '13px 15px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: 12,
        }}
        onClick={() => openEditReminder(rem)}
      >
        <button
          type="button"
          className={`reminder-check ${rem.completed ? 'checked' : ''} ${overdue ? 'overdue' : ''}`}
          style={{ marginTop: 2 }}
          aria-label={rem.completed ? 'Reabrir lembrete' : 'Concluir lembrete'}
          onClick={(e) => {
            e.stopPropagation();
            void handleToggle(rem);
          }}
        >
          {rem.completed && <Check size={14} strokeWidth={3} />}
        </button>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              className="sensitive-text"
              style={{
                fontWeight: 500,
                fontSize: '0.94rem',
                textDecoration: rem.completed ? 'line-through' : 'none',
                color: rem.completed ? 'var(--text-muted)' : 'var(--text-primary)',
              }}
            >
              {rem.title}
            </span>

            {activeView?.kind === 'smart' && listObj && (
              <span className="badge">
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    backgroundColor: getListColorDot(listObj.color),
                  }}
                />
                {listObj.name}
              </span>
            )}

            {overdue && (
              <span className="badge badge-danger">
                <AlertCircle size={11} />
                Atrasado
              </span>
            )}
            {rem.completed && <span className="badge badge-success">Concluído</span>}
            {!rem.completed && !overdue && rem.priority === 'Alta' && (
              <span className="badge badge-danger">Alta</span>
            )}
            {hasRec && (
              <span className="badge badge-accent">
                <Repeat size={11} />
                {recLabel}
              </span>
            )}
          </div>

          {rem.description && (
            <p
              className="sensitive-text"
              style={{ margin: '4px 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}
            >
              {rem.description}
            </p>
          )}

          {rem.date && (
            <div
              style={{
                marginTop: 6,
                fontSize: '0.79rem',
                fontWeight: overdue ? 600 : 400,
                color: overdue ? 'var(--status-danger)' : 'var(--text-muted)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              {overdue && <AlertCircle size={12} />}
              <span>
                {formatShortDatePtBr(rem.date)}
                {rem.time ? ` às ${rem.time}` : ''}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  /* ==================== SUB-TELA: DENTRO DE UMA LISTA OU HOJE / TODOS ==================== */
  const renderListDetailView = () => {
    if (!activeView) return null;

    const title =
      activeView.kind === 'smart'
        ? activeView.id === 'hoje'
          ? 'Hoje'
          : 'Todos os Lembretes'
        : currentListObj?.name || 'Lista';

    return (
      <div>
        <div className="back-nav-row">
          <BackButton
            label="Voltar para Listas"
            onClick={() => {
              setActiveView(null);
              setShowCompleted(false);
            }}
          />
        </div>

        <div className="module-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {currentListObj && (
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    backgroundColor: getListColorDot(currentListObj.color),
                    flexShrink: 0,
                  }}
                />
              )}
              <h1 className="module-title">{title}</h1>
            </div>
            <p className="module-subtitle">
              {activeItems.length} {activeItems.length === 1 ? 'lembrete ativo' : 'lembretes ativos'}
            </p>
          </div>

          <div className="module-actions">
            {completedItems.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowCompleted((s) => !s)}
              >
                {showCompleted
                  ? 'Ocultar concluídos'
                  : `Mostrar concluídos (${completedItems.length})`}
              </button>
            )}

            {currentListObj && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => setConfirmDeleteList(currentListObj)}
              >
                <Trash2 size={15} />
                <span>Excluir Lista</span>
              </button>
            )}

            <button type="button" className="btn btn-primary" onClick={() => openNewReminder()}>
              <Plus size={16} />
              <span>Novo Lembrete</span>
            </button>
          </div>
        </div>

        {activeItems.length === 0 && (!showCompleted || completedItems.length === 0) ? (
          <EmptyState
            icon={<CheckSquare size={20} />}
            title="Nenhum lembrete ativo aqui"
            description="Adicione um item com data, horário opcional e repetição flexível."
            action={
              <button type="button" className="btn btn-primary" onClick={() => openNewReminder()}>
                <Plus size={15} />
                <span>Novo Lembrete</span>
              </button>
            }
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {activeItems.map(renderReminderRow)}

            {showCompleted && completedItems.length > 0 && (
              <>
                <p className="section-label" style={{ marginTop: 18, marginBottom: 6 }}>
                  Concluídos ({completedItems.length})
                </p>
                {completedItems.map(renderReminderRow)}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  /* ==================== TELA PRINCIPAL: LISTAS PERSONALIZADAS ==================== */
  const renderListsHome = () => (
    <div>
      <div className="module-header">
        <div>
          <h1 className="module-title">Lembretes</h1>
          <p className="module-subtitle">Crie suas listas pessoais com repetições flexíveis</p>
        </div>

        <div className="module-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setListModalOpen(true)}>
            <FolderPlus size={16} />
            <span>Nova Lista</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={() => openNewReminder()}>
            <Plus size={16} />
            <span>Novo Lembrete</span>
          </button>
        </div>
      </div>

      {/* Cartões compactos de resumo rápido: Hoje e Todos */}
      <div className="reminders-smart-grid">
        <button
          type="button"
          className="card-interactive"
          style={{
            padding: '16px 18px',
            borderRadius: 'var(--radius-lg)',
            textAlign: 'left',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
          onClick={() => setActiveView({ kind: 'smart', id: 'hoje' })}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="app-card-icon">
              <Calendar size={18} />
            </span>
            <div>
              <div style={{ fontSize: '0.94rem', fontWeight: 600 }}>Hoje</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Para o dia de hoje</div>
            </div>
          </div>
          <strong style={{ fontSize: '1.35rem' }}>{counts.todayCount}</strong>
        </button>

        <button
          type="button"
          className="card-interactive"
          style={{
            padding: '16px 18px',
            borderRadius: 'var(--radius-lg)',
            textAlign: 'left',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
          onClick={() => setActiveView({ kind: 'smart', id: 'todos' })}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="app-card-icon">
              <Inbox size={18} />
            </span>
            <div>
              <div style={{ fontSize: '0.94rem', fontWeight: 600 }}>Todos</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                {counts.totalOverdue > 0 ? (
                  <span style={{ color: 'var(--status-danger)', fontWeight: 500 }}>
                    {counts.totalOverdue} {counts.totalOverdue === 1 ? 'atrasado' : 'atrasados'}
                  </span>
                ) : (
                  'Ativos em todas as listas'
                )}
              </div>
            </div>
          </div>
          <strong style={{ fontSize: '1.35rem' }}>{counts.totalActive}</strong>
        </button>
      </div>

      {/* Minhas Listas — zeradas por padrão */}
      <p className="section-label">Minhas Listas</p>
      {data.reminderLists.length === 0 ? (
        <EmptyState
          icon={<FolderPlus size={20} />}
          title="Nenhuma lista criada ainda"
          description="Crie suas próprias listas personalizadas (ex.: Higiene, Contas a Pagar, Lembretes Aleatórios) para organizar seus itens do seu jeito."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setListModalOpen(true)}>
              <Plus size={15} />
              <span>Criar primeira lista</span>
            </button>
          }
        />
      ) : (
        <div className="reminders-lists-grid">
          {data.reminderLists.map((list) => {
            const activeCount = counts.byList.get(list.id) || 0;
            const overdueCount = counts.overdueByList.get(list.id) || 0;
            return (
              <button
                key={list.id}
                type="button"
                className="card-interactive"
                style={{
                  padding: '15px 16px',
                  borderRadius: 'var(--radius-md)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  textAlign: 'left',
                }}
                onClick={() => setActiveView({ kind: 'list', id: list.id })}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
                  <span
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: '50%',
                      backgroundColor: getListColorDot(list.color),
                      flexShrink: 0,
                    }}
                  />
                  <span
                    style={{
                      fontWeight: 500,
                      fontSize: '0.94rem',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {list.name}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  {overdueCount > 0 && (
                    <span className="badge badge-danger">
                      {overdueCount} {overdueCount === 1 ? 'atrasado' : 'atrasados'}
                    </span>
                  )}
                  <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    {activeCount}
                  </span>
                  <ChevronRight size={16} color="var(--text-muted)" />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <>
      {activeView ? renderListDetailView() : renderListsHome()}

      {/* Dialog: Criar / Editar Lembrete com Recorrência Flexível */}
      <Dialog
        open={modalOpen}
        title={editing ? 'Editar Lembrete' : 'Novo Lembrete'}
        onClose={() => setModalOpen(false)}
      >
        <form className="form-grid" onSubmit={(e) => void handleSaveReminder(e)}>
          {formError && <div className="form-error">{formError}</div>}

          <label className="field">
            <span className="field-label">Título *</span>
            <input
              className="input"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Ex.: Cortar o cabelo, Comprar itens de higiene"
              required
            />
          </label>

          <label className="field">
            <span className="field-label">Notas / Descrição (opcional)</span>
            <textarea
              className="textarea"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Detalhes adicionais..."
            />
          </label>

          <div className="form-row-2">
            <label className="field">
              <span className="field-label">Lista</span>
              <select
                className="select"
                value={form.listId}
                onChange={(e) => setForm((f) => ({ ...f, listId: e.target.value }))}
              >
                <option value="">Sem lista</option>
                {data.reminderLists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Prioridade</span>
              <select
                className="select"
                value={form.priority}
                onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as PriorityLevel }))}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="form-row-2">
            <label className="field">
              <span className="field-label">Data de início</span>
              <input
                type="date"
                className="input"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              />
            </label>
            <label className="field">
              <span className="field-label">Horário (opcional)</span>
              <input
                type="time"
                className="input"
                value={form.time}
                onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))}
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">Repetir</span>
            <select
              className="select"
              value={form.frequency}
              onChange={(e) =>
                setForm((f) => ({ ...f, frequency: e.target.value as RecurrenceFrequency }))
              }
            >
              <option value="none">Não repetir</option>
              <option value="daily">Diariamente</option>
              <option value="weekly">Semanalmente (toda semana)</option>
              <option value="biweekly">Quinzenalmente (uma semana sim, outra não)</option>
              <option value="monthly">Mensalmente (1x ao mês)</option>
              <option value="yearly">Anualmente (1x ao ano)</option>
              <option value="custom">Personalizada (a cada X dias, semanas, meses ou anos)</option>
            </select>
          </label>

          {form.frequency === 'custom' && (
            <div className="form-row-2">
              <label className="field">
                <span className="field-label">A cada</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  className="input"
                  value={form.customInterval}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, customInterval: Math.max(1, Number(e.target.value) || 1) }))
                  }
                />
              </label>

              <label className="field">
                <span className="field-label">Unidade</span>
                <select
                  className="select"
                  value={form.customUnit}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, customUnit: e.target.value as RecurrenceUnit }))
                  }
                >
                  <option value="days">Dias</option>
                  <option value="weeks">Semanas</option>
                  <option value="months">Meses</option>
                  <option value="years">Anos</option>
                </select>
              </label>
            </div>
          )}

          {(form.frequency === 'weekly' ||
            form.frequency === 'biweekly' ||
            (form.frequency === 'custom' && form.customUnit === 'weeks')) && (
            <div className="field">
              <span className="field-label">
                {form.frequency === 'biweekly'
                  ? 'Dias da semana (a cada 2 semanas)'
                  : form.frequency === 'custom'
                    ? `Dias da semana (a cada ${form.customInterval} ${form.customInterval === 1 ? 'semana' : 'semanas'})`
                    : 'Dias da semana (selecione 1 ou mais)'}
              </span>
              <div className="weekday-picker">
                {WEEKDAYS_SHORT.map((label, idx) => (
                  <button
                    key={label}
                    type="button"
                    className={`weekday-pill ${form.weekdays.includes(idx) ? 'active' : ''}`}
                    onClick={() => toggleWeekday(idx)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {form.frequency !== 'none' && (() => {
            const basePreviewDate = isValidDateStr(form.date) ? form.date : today;
            const previewCfg: RecurrenceConfig =
              form.frequency === 'weekly'
                ? { frequency: 'weekly', interval: 1, weekdays: form.weekdays }
                : form.frequency === 'biweekly'
                  ? { frequency: 'biweekly', interval: 2, weekdays: form.weekdays }
                  : form.frequency === 'monthly'
                    ? { frequency: 'monthly', dayOfMonth: Number(basePreviewDate.split('-')[2]) || 1 }
                    : form.frequency === 'custom'
                      ? {
                          frequency: 'custom',
                          interval: Math.max(1, Math.trunc(form.customInterval || 1)),
                          unit: form.customUnit,
                          ...(form.customUnit === 'weeks' ? { weekdays: form.weekdays } : {}),
                          ...(form.customUnit === 'months'
                            ? { dayOfMonth: Number(basePreviewDate.split('-')[2]) || 1 }
                            : {}),
                        }
                      : { frequency: form.frequency };
            const nextPreview = computeNextRecurrenceDate(
              basePreviewDate,
              frequencyToRuleLabel(form.frequency),
              previewCfg
            );
            return nextPreview ? (
              <p
                style={{
                  margin: '-4px 0 8px',
                  fontSize: '0.78rem',
                  color: 'var(--text-muted)',
                }}
              >
                Próxima repetição após concluir: {formatFullDatePtBr(nextPreview)}
              </p>
            ) : null;
          })()}

          <div className="form-actions" style={{ justifyContent: editing ? 'space-between' : 'flex-end' }}>
            {editing && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setModalOpen(false);
                  setConfirmDelete(editing);
                }}
              >
                <Trash2 size={15} />
                <span>Excluir</span>
              </button>
            )}
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                Salvar
              </button>
            </div>
          </div>
        </form>
      </Dialog>

      {/* Dialog: Nova Lista com Cor Discreta */}
      <Dialog open={listModalOpen} title="Nova Lista de Lembretes" onClose={() => setListModalOpen(false)}>
        <form className="form-grid" onSubmit={(e) => void handleCreateList(e)}>
          <label className="field">
            <span className="field-label">Nome da Lista *</span>
            <input
              className="input"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              placeholder="Ex.: Higiene, Contas a Pagar, Lembretes Aleatórios"
              required
            />
          </label>

          <div className="field">
            <span className="field-label">Cor discreta</span>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {LIST_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  title={c.label}
                  aria-label={c.label}
                  onClick={() => setNewListColor(c.id)}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    border:
                      newListColor === c.id
                        ? '2.5px solid var(--text-primary)'
                        : '1px solid var(--border-strong)',
                    backgroundColor: c.dot,
                    cursor: 'pointer',
                  }}
                />
              ))}
            </div>
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setListModalOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              Criar Lista
            </button>
          </div>
        </form>
      </Dialog>

      {/* Confirmação: Excluir Lembrete */}
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Excluir lembrete"
        message={`Deseja excluir definitivamente "${confirmDelete?.title || ''}"?`}
        confirmLabel="Excluir"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (!confirmDelete) return;
          await deleteReminder(confirmDelete.id);
          await refreshData();
          setConfirmDelete(null);
          showToast('Lembrete excluído.', 'info');
        }}
      />

      {/* Confirmação: Excluir Lista em Cascata (apaga definitivamente os lembretes vinculados) */}
      <ConfirmDialog
        open={Boolean(confirmDeleteList)}
        title="Excluir lista definitivamente"
        message={
          confirmDeleteListItemCount > 0
            ? `Deseja excluir definitivamente a lista "${confirmDeleteList?.name || ''}" e todos os ${confirmDeleteListItemCount} ${
                confirmDeleteListItemCount === 1 ? 'lembrete vinculado' : 'lembretes vinculados'
              } a ela? Esta ação não pode ser desfeita.`
            : `Deseja excluir definitivamente a lista "${confirmDeleteList?.name || ''}"?`
        }
        confirmLabel="Excluir lista e lembretes"
        onCancel={() => setConfirmDeleteList(null)}
        onConfirm={async () => {
          if (!confirmDeleteList) return;
          const deletedCount = await deleteReminderList(confirmDeleteList.id);
          setActiveView(null);
          await refreshData();
          setConfirmDeleteList(null);
          showToast(
            deletedCount > 0
              ? `Lista excluída junto com ${deletedCount} ${deletedCount === 1 ? 'lembrete' : 'lembretes'}.`
              : 'Lista excluída.',
            'info'
          );
        }}
      />
    </>
  );
}
