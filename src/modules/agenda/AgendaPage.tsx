import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  MapPin,
  Plus,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BackButton } from '../../components/BackButton';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { deleteCalendarEvent, saveCalendarEvent } from '../../database/repositories';
import type { CalendarEvent, CalendarEventCategory } from '../../database/types';
import {
  addMonths,
  formatCurrency,
  formatMonthKey,
  getCurrentMonthKey,
  getExpensesForMonth,
} from '../finance/financeEngine';
import {
  addDays,
  doTimeRangesOverlap,
  formatFullDatePtBr,
  formatMonthYearPtBr,
  formatShortDatePtBr,
  getMonthGridDays,
  getTodayStr,
  getWeekDays,
  getWeekdayLabels,
  isValidDateStr,
} from '../../utils/dates';

const CATEGORIES: CalendarEventCategory[] = [
  'Pessoal',
  'Audiência',
  'Reunião',
  'Consulta',
  'Evento',
  'Outro',
];

interface UnifiedAgendaItem {
  key: string;
  origin: 'agenda' | 'faculdade' | 'lembretes' | 'financas';
  originLabel: 'Compromisso' | 'Faculdade' | 'Lembrete' | 'Finanças';
  id: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  allDay: boolean;
  category: string;
  location?: string;
  description?: string;
  rawEvent?: CalendarEvent;
  financeAmount?: number;
  financePaid?: boolean;
  financeGroup?: string;
  financeCycle?: string;
}

export function AgendaPage() {
  const {
    data,
    refreshData,
    showToast,
    quickCreateTarget,
    quickCreateDate,
    triggerQuickCreate,
    consumeQuickCreate,
  } = useApp();
  const navigate = useNavigate();

  const [view, setView] = useState<'mes' | 'semana' | 'lista'>('mes');
  const [selectedDate, setSelectedDate] = useState(getTodayStr());
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth());
  const [originFilter, setOriginFilter] = useState<'todas' | 'agenda' | 'faculdade' | 'lembretes' | 'financas'>('todas');

  // Modal Compromisso
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [form, setForm] = useState({
    title: '',
    description: '',
    date: getTodayStr(),
    startTime: '09:00',
    endTime: '10:00',
    allDay: false,
    location: '',
    category: 'Pessoal' as CalendarEventCategory,
    notes: '',
  });
  const [formError, setFormError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<CalendarEvent | null>(null);

  const today = getTodayStr();

  // Unificação total sem duplicidade: Compromissos + Faculdade + Lembretes + Contas/Vencimentos de Finanças
  const unifiedItems = useMemo<UnifiedAgendaItem[]>(() => {
    const list: UnifiedAgendaItem[] = [];

    for (const ev of data.calendarEvents) {
      list.push({
        key: `ev-${ev.id}`,
        origin: 'agenda',
        originLabel: 'Compromisso',
        id: ev.id,
        title: ev.title,
        date: ev.date,
        startTime: ev.allDay ? '' : ev.startTime,
        endTime: ev.allDay ? '' : ev.endTime,
        allDay: ev.allDay,
        category: ev.category,
        location: ev.location,
        description: ev.description,
        rawEvent: ev,
      });
    }

    for (const act of data.academicActivities) {
      if (!act.date || act.status === 'Cancelado') continue;
      list.push({
        key: `act-${act.id}`,
        origin: 'faculdade',
        originLabel: 'Faculdade',
        id: act.id,
        title: act.title,
        date: act.date,
        startTime: act.time || '',
        endTime: '',
        allDay: !act.time,
        category: act.type,
        description: act.description,
      });
    }

    for (const rem of data.reminders) {
      if (rem.completed || !rem.date) continue;
      list.push({
        key: `rem-${rem.id}`,
        origin: 'lembretes',
        originLabel: 'Lembrete',
        id: rem.id,
        title: rem.title,
        date: rem.date,
        startTime: rem.time || '',
        endTime: '',
        allDay: !rem.time,
        category: rem.priority === 'Alta' ? 'Prioridade alta' : 'Lembrete',
        description: rem.description,
      });
    }

    // Projeta vencimentos de Finanças diretamente da store (Minhas Contas + Cartão + Mãe)
    const calMonthKey = formatMonthKey(calYear, calMonth + 1);
    const monthsToProject = new Set<string>([
      addMonths(calMonthKey, -1),
      calMonthKey,
      addMonths(calMonthKey, 1),
      getCurrentMonthKey(),
      addMonths(getCurrentMonthKey(), 1),
      selectedDate.slice(0, 7),
    ]);

    for (const monthKey of monthsToProject) {
      if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;
      const [yStr, mStr] = monthKey.split('-');
      const year = Number(yStr);
      const month = Number(mStr);
      const daysInMonth = new Date(year, month, 0).getDate();
      const projected = getExpensesForMonth(
        data.finance.expenses,
        monthKey,
        data.finance.statuses
      );

      for (const exp of projected) {
        const dueDay = Math.min(exp.diaVencimento ?? 1, daysInMonth);
        const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`;
        const groupLabel =
          exp.tipo === 'cartao'
            ? 'Cartão'
            : exp.responsavel === 'Mãe'
              ? 'Contas da Mãe'
              : 'Minhas Contas';

        list.push({
          key: `fin-${exp.id}-${monthKey}`,
          origin: 'financas',
          originLabel: 'Finanças',
          id: exp.id,
          title: exp.nome,
          date: dateStr,
          startTime: '',
          endTime: '',
          allDay: true,
          category: groupLabel,
          financeAmount: exp.valor,
          financePaid: exp.pago,
          financeGroup: groupLabel,
          financeCycle: exp.parcelaLabel,
        });
      }
    }

    return list.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
    });
  }, [
    data.calendarEvents,
    data.academicActivities,
    data.reminders,
    data.finance.expenses,
    data.finance.statuses,
    calYear,
    calMonth,
    selectedDate,
  ]);

  const filteredItems = useMemo(() => {
    return unifiedItems.filter((item) => {
      if (originFilter !== 'todas' && item.origin !== originFilter) return false;
      return true;
    });
  }, [unifiedItems, originFilter]);

  const conflictMap = useMemo(() => {
    const map = new Map<string, string[]>();
    const byDate = new Map<string, UnifiedAgendaItem[]>();
    for (const item of unifiedItems) {
      if (item.allDay || !item.startTime) continue;
      const arr = byDate.get(item.date) || [];
      arr.push(item);
      byDate.set(item.date, arr);
    }

    for (const dayItems of byDate.values()) {
      for (let i = 0; i < dayItems.length; i += 1) {
        for (let j = i + 1; j < dayItems.length; j += 1) {
          const a = dayItems[i];
          const b = dayItems[j];
          if (doTimeRangesOverlap(a.startTime, a.endTime, b.startTime, b.endTime)) {
            const listA = map.get(a.key) || [];
            listA.push(b.title);
            map.set(a.key, listA);

            const listB = map.get(b.key) || [];
            listB.push(a.title);
            map.set(b.key, listB);
          }
        }
      }
    }
    return map;
  }, [unifiedItems]);

  const formConflicts = useMemo(() => {
    if (form.allDay || !form.date || !form.startTime) return [];
    return unifiedItems
      .filter((item) => {
        if (editing && item.origin === 'agenda' && item.id === editing.id) return false;
        if (item.date !== form.date || item.allDay || !item.startTime) return false;
        return doTimeRangesOverlap(form.startTime, form.endTime, item.startTime, item.endTime);
      })
      .map((item) => item.title);
  }, [form.allDay, form.date, form.startTime, form.endTime, unifiedItems, editing]);

  const itemsByDate = useMemo(() => {
    const map = new Map<string, UnifiedAgendaItem[]>();
    for (const item of filteredItems) {
      const arr = map.get(item.date) || [];
      arr.push(item);
      map.set(item.date, arr);
    }
    return map;
  }, [filteredItems]);

  const openNewEvent = (prefillDate?: string) => {
    setEditing(null);
    setForm({
      title: '',
      description: '',
      date: prefillDate || selectedDate || getTodayStr(),
      startTime: '09:00',
      endTime: '10:00',
      allDay: false,
      location: '',
      category: 'Pessoal',
      notes: '',
    });
    setFormError('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (quickCreateTarget === 'event') {
      const targetDate = quickCreateDate;
      consumeQuickCreate();
      openNewEvent(targetDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCreateTarget]);

  const openItem = (item: UnifiedAgendaItem) => {
    if (item.origin === 'agenda' && item.rawEvent) {
      const ev = item.rawEvent;
      setEditing(ev);
      setForm({
        title: ev.title,
        description: ev.description,
        date: ev.date,
        startTime: ev.startTime || '09:00',
        endTime: ev.endTime || '',
        allDay: ev.allDay,
        location: ev.location,
        category: ev.category,
        notes: ev.notes,
      });
      setFormError('');
      setModalOpen(true);
    } else if (item.origin === 'faculdade') {
      navigate('/faculdade');
    } else if (item.origin === 'financas') {
      navigate('/financeiro');
    } else {
      navigate('/lembretes');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setFormError('Informe o título do compromisso.');
      return;
    }
    if (!isValidDateStr(form.date)) {
      setFormError('Informe uma data válida.');
      return;
    }
    if (!form.allDay && !form.startTime) {
      setFormError('Informe o horário inicial ou marque "Dia inteiro".');
      return;
    }

    await saveCalendarEvent({
      id: editing?.id,
      createdAt: editing?.createdAt,
      title: form.title.trim(),
      description: form.description.trim(),
      date: form.date,
      startTime: form.allDay ? '' : form.startTime,
      endTime: form.allDay ? '' : form.endTime,
      allDay: form.allDay,
      location: form.location.trim(),
      category: form.category,
      notes: form.notes.trim(),
    });
    await refreshData();
    setSelectedDate(form.date);
    setModalOpen(false);
    showToast(editing ? 'Compromisso atualizado.' : 'Compromisso salvo na Agenda.', 'success');
  };

  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const monthCells = useMemo(() => getMonthGridDays(calYear, calMonth), [calYear, calMonth]);
  const selectedDayItems = itemsByDate.get(selectedDate) || [];

  const getOriginDotColor = (origin: UnifiedAgendaItem['origin']) => {
    if (origin === 'agenda') return 'var(--text-primary)';
    if (origin === 'faculdade') return 'var(--status-success)';
    if (origin === 'financas') return 'var(--accent-bronze)';
    return 'var(--status-danger)';
  };

  const renderAgendaCard = (item: UnifiedAgendaItem) => {
    const conflicts = conflictMap.get(item.key) || [];
    const originBadgeClass =
      item.origin === 'faculdade'
        ? 'badge-success'
        : item.origin === 'lembretes'
          ? 'badge-danger'
          : 'badge-accent';

    return (
      <div
        key={item.key}
        className="card-interactive"
        style={{
          padding: '12px 14px',
          borderLeft: `3px solid ${
            conflicts.length > 0 ? 'var(--status-warning)' : getOriginDotColor(item.origin)
          }`,
        }}
        onClick={() => openItem(item)}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <strong style={{ fontSize: '0.92rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {item.origin === 'financas' && <Wallet size={14} color="var(--accent-bronze)" />}
            <span>{item.title}</span>
          </strong>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {item.origin === 'financas' && item.financeAmount != null && (
              <strong className="fin-num" style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>
                {formatCurrency(item.financeAmount)}
              </strong>
            )}
            <span className={`badge ${originBadgeClass}`}>{item.originLabel}</span>
            {item.origin === 'financas' ? (
              <span className={`badge ${item.financePaid ? 'badge-success' : 'badge-danger'}`}>
                {item.financePaid ? 'Pago' : 'Pendente'}
              </span>
            ) : (
              item.category !== item.originLabel && <span className="badge">{item.category}</span>
            )}
          </div>
        </div>

        <div
          style={{
            marginTop: 5,
            fontSize: '0.79rem',
            color: 'var(--text-secondary)',
            display: 'flex',
            gap: 12,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <span>
            {item.origin === 'financas'
              ? `${item.financeGroup || 'Finanças'}${item.financeCycle ? ` · ${item.financeCycle}` : ''}`
              : item.allDay
                ? 'Dia inteiro / sem horário'
                : item.endTime
                  ? `${item.startTime} – ${item.endTime}`
                  : item.startTime}
          </span>
          {item.location && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <MapPin size={13} />
              {item.location}
            </span>
          )}
        </div>

        {conflicts.length > 0 && (
          <div
            style={{
              marginTop: 7,
              fontSize: '0.76rem',
              color: 'var(--status-warning)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <AlertTriangle size={13} />
            <span className="sensitive-text">Conflito de horário com {conflicts[0]}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="back-nav-row">
        <BackButton label="Voltar" onClick={() => navigate('/')} />
      </div>

      <div className="module-header">
        <div>
          <h1 className="module-title">Agenda</h1>
          <p className="module-subtitle">
            Calendário unificado: Compromissos, Faculdade, Lembretes e Vencimentos de Finanças
          </p>
        </div>

        {/* 3 Botões de Ação Rápida diretamente na Agenda */}
        <div className="module-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              triggerQuickCreate('activity', selectedDate);
              navigate('/faculdade');
            }}
          >
            <GraduationCap size={15} />
            <span>Nova Atividade</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              triggerQuickCreate('reminder', selectedDate);
              navigate('/lembretes');
            }}
          >
            <CheckSquare size={15} />
            <span>Novo Lembrete</span>
          </button>

          <button type="button" className="btn btn-primary" onClick={() => openNewEvent(selectedDate)}>
            <Plus size={16} />
            <span>Novo Compromisso</span>
          </button>
        </div>
      </div>

      {/* Controles de Visualização + Filtro de Origem */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 16,
          flexWrap: 'wrap',
        }}
      >
        <div className="tabs-bar" role="tablist">
          {(
            [
              ['mes', 'Calendário Mensal'],
              ['semana', 'Semana'],
              ['lista', 'Lista'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={view === k}
              className={`tab-btn ${view === k ? 'active' : ''}`}
              onClick={() => setView(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          className="select"
          style={{ width: 'auto', minWidth: 170 }}
          value={originFilter}
          onChange={(e) => setOriginFilter(e.target.value as typeof originFilter)}
          aria-label="Filtrar por origem"
        >
          <option value="todas">Todas as origens</option>
          <option value="agenda">Compromissos</option>
          <option value="financas">Finanças</option>
          <option value="faculdade">Faculdade</option>
          <option value="lembretes">Lembretes</option>
        </select>
      </div>

      {/* VIEW PRINCIPAL: CALENDÁRIO MENSAL UNIFICADO + PAINEL DO DIA */}
      {view === 'mes' && (
        <div className="agenda-unified-grid">
          <div className="card" style={{ padding: 16 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 14,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Mês anterior"
                  onClick={() => {
                    if (calMonth === 0) {
                      setCalYear((y) => y - 1);
                      setCalMonth(11);
                    } else {
                      setCalMonth((m) => m - 1);
                    }
                  }}
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: 34, padding: '0 12px', fontSize: '0.8rem' }}
                  onClick={() => {
                    const t = getTodayStr();
                    setSelectedDate(t);
                    setCalYear(new Date().getFullYear());
                    setCalMonth(new Date().getMonth());
                  }}
                >
                  Hoje
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Próximo mês"
                  onClick={() => {
                    if (calMonth === 11) {
                      setCalYear((y) => y + 1);
                      setCalMonth(0);
                    } else {
                      setCalMonth((m) => m + 1);
                    }
                  }}
                >
                  <ChevronRight size={18} />
                </button>
              </div>

              <strong style={{ fontSize: '0.94rem' }}>{formatMonthYearPtBr(calYear, calMonth)}</strong>
            </div>

            <div className="calendar-month-grid" style={{ marginBottom: 4 }}>
              {getWeekdayLabels().map((w) => (
                <div key={w} className="calendar-weekday">
                  {w}
                </div>
              ))}
            </div>

            <div className="calendar-month-grid">
              {monthCells.map((cell) => {
                const items = itemsByDate.get(cell.dateStr) || [];
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    className={`calendar-cell ${!cell.inMonth ? 'outside' : ''} ${
                      cell.dateStr === today ? 'today' : ''
                    } ${cell.dateStr === selectedDate ? 'selected' : ''}`}
                    onClick={() => setSelectedDate(cell.dateStr)}
                  >
                    <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>{cell.day}</span>
                    {items.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                        {items.slice(0, 4).map((it) => (
                          <span
                            key={it.key}
                            title={`${it.originLabel}: ${it.title}`}
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              backgroundColor: getOriginDotColor(it.origin),
                            }}
                          />
                        ))}
                        {items.length > 4 && (
                          <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>
                            +{items.length - 4}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Legenda discreta */}
            <div
              style={{
                display: 'flex',
                gap: 14,
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid var(--border-subtle)',
                fontSize: '0.74rem',
                color: 'var(--text-secondary)',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: 'var(--text-primary)' }} />
                Compromisso
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: 'var(--accent-bronze)' }} />
                Finanças
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: 'var(--status-success)' }} />
                Faculdade
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: 'var(--status-danger)' }} />
                Lembrete
              </span>
            </div>
          </div>

          {/* Painel do Dia Selecionado (ao lado no Desktop / logo abaixo no Mobile) */}
          <div className="card" style={{ padding: 18 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 14,
              }}
            >
              <div>
                <div className="editorial-summary-eyebrow">Dia selecionado</div>
                <strong style={{ fontSize: '0.96rem' }}>{formatFullDatePtBr(selectedDate)}</strong>
              </div>
              <span className="badge badge-accent">{selectedDayItems.length}</span>
            </div>

            {selectedDayItems.length === 0 ? (
              <div
                style={{
                  padding: '22px 14px',
                  textAlign: 'center',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px dashed var(--border-strong)',
                  fontSize: '0.84rem',
                  color: 'var(--text-secondary)',
                }}
              >
                Nenhum compromisso, vencimento financeiro, atividade acadêmica ou lembrete neste dia.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {selectedDayItems.map(renderAgendaCard)}
              </div>
            )}

            <div
              style={{
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid var(--border-subtle)',
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 36, fontSize: '0.78rem', padding: '0 10px' }}
                onClick={() => openNewEvent(selectedDate)}
              >
                <Plus size={13} />
                <span>Compromisso</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 36, fontSize: '0.78rem', padding: '0 10px' }}
                onClick={() => {
                  triggerQuickCreate('activity', selectedDate);
                  navigate('/faculdade');
                }}
              >
                <Plus size={13} />
                <span>Faculdade</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 36, fontSize: '0.78rem', padding: '0 10px' }}
                onClick={() => {
                  triggerQuickCreate('reminder', selectedDate);
                  navigate('/lembretes');
                }}
              >
                <Plus size={13} />
                <span>Lembrete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW: SEMANA */}
      {view === 'semana' && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="icon-btn"
                aria-label="Semana anterior"
                onClick={() => setSelectedDate((d) => addDays(d, -7))}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 36 }}
                onClick={() => setSelectedDate(getTodayStr())}
              >
                Hoje
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Próxima semana"
                onClick={() => setSelectedDate((d) => addDays(d, 7))}
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <strong style={{ fontSize: '0.92rem' }}>{formatFullDatePtBr(selectedDate)}</strong>
          </div>

          <div className="calendar-week-grid">
            {weekDays.map((day) => {
              const items = itemsByDate.get(day.dateStr) || [];
              return (
                <div
                  key={day.dateStr}
                  className="card"
                  style={{
                    padding: 12,
                    borderColor: day.dateStr === today ? 'var(--border-focus)' : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                        {day.weekdayShort}
                      </div>
                      <div style={{ fontSize: '1rem', fontWeight: 600 }}>{day.day}</div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 30, height: 30 }}
                      aria-label={`Adicionar compromisso em ${day.dateStr}`}
                      onClick={() => openNewEvent(day.dateStr)}
                    >
                      <Plus size={14} />
                    </button>
                  </div>

                  {items.length === 0 ? (
                    <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Livre</span>
                  ) : (
                    items.map((item) => {
                      const conflicts = conflictMap.get(item.key) || [];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          className="card-interactive"
                          style={{
                            padding: 8,
                            textAlign: 'left',
                            borderLeft: `2px solid ${
                              conflicts.length > 0 ? 'var(--status-warning)' : getOriginDotColor(item.origin)
                            }`,
                          }}
                          onClick={() => openItem(item)}
                        >
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                            {item.allDay ? 'Dia inteiro' : item.startTime} · {item.originLabel}
                          </div>
                          <div className="sensitive-text" style={{ fontSize: '0.8rem', fontWeight: 500, marginTop: 2 }}>
                            {item.title}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW: LISTA */}
      {view === 'lista' &&
        (filteredItems.length === 0 ? (
          <EmptyState
            icon={<CalendarIcon size={20} />}
            title="Agenda sem registros"
            description="Cadastre compromissos, atividades acadêmicas ou lembretes com data para visualizar tudo aqui."
            action={
              <button type="button" className="btn btn-primary" onClick={() => openNewEvent()}>
                <Plus size={15} />
                <span>Novo Compromisso</span>
              </button>
            }
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {filteredItems.map((item) => (
              <div key={item.key}>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                  {formatShortDatePtBr(item.date)} · {item.date}
                </div>
                {renderAgendaCard(item)}
              </div>
            ))}
          </div>
        ))}

      {/* Dialog: Compromisso Geral */}
      <Dialog
        open={modalOpen}
        title={editing ? 'Editar Compromisso' : 'Novo Compromisso'}
        onClose={() => setModalOpen(false)}
      >
        <form className="form-grid" onSubmit={(e) => void handleSave(e)}>
          {formError && <div className="form-error">{formError}</div>}

          {formConflicts.length > 0 && (
            <div className="form-warning" role="alert">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Conflito de horário com <strong>{formConflicts[0]}</strong>
                {formConflicts.length > 1 ? ` (+${formConflicts.length - 1})` : ''}. Você ainda pode salvar normalmente.
              </span>
            </div>
          )}

          <label className="field">
            <span className="field-label">Título *</span>
            <input
              className="input"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Ex.: Audiência, Reunião, Consulta"
              required
            />
          </label>

          <div className="form-row-2">
            <label className="field">
              <span className="field-label">Data *</span>
              <input
                type="date"
                className="input"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                required
              />
            </label>

            <label className="field">
              <span className="field-label">Categoria</span>
              <select
                className="select"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as CalendarEventCategory }))}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: '0.88rem' }}>
            <input
              type="checkbox"
              checked={form.allDay}
              onChange={(e) => setForm((f) => ({ ...f, allDay: e.target.checked }))}
            />
            <span>Dia inteiro</span>
          </label>

          {!form.allDay && (
            <div className="form-row-2">
              <label className="field">
                <span className="field-label">Horário inicial *</span>
                <input
                  type="time"
                  className="input"
                  value={form.startTime}
                  onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                  required
                />
              </label>

              <label className="field">
                <span className="field-label">Horário final</span>
                <input
                  type="time"
                  className="input"
                  value={form.endTime}
                  onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                />
              </label>
            </div>
          )}

          <label className="field">
            <span className="field-label">Local (opcional)</span>
            <input
              className="input"
              value={form.location}
              onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
              placeholder="Endereço, sala ou link da chamada"
            />
          </label>

          <label className="field">
            <span className="field-label">Descrição</span>
            <textarea
              className="textarea"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </label>

          <label className="field">
            <span className="field-label">Observações</span>
            <input
              className="input"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </label>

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

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Excluir compromisso"
        message={`Deseja excluir definitivamente "${confirmDelete?.title || ''}"?`}
        confirmLabel="Excluir"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (!confirmDelete) return;
          await deleteCalendarEvent(confirmDelete.id);
          await refreshData();
          setConfirmDelete(null);
          showToast('Compromisso excluído.', 'info');
        }}
      />
    </div>
  );
}
