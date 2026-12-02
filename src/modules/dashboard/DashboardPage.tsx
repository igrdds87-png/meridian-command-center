import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { formatShortDatePtBr, getTodayStr, isDateOverdue } from '../../utils/dates';

export function DashboardPage() {
  const { data } = useApp();
  const navigate = useNavigate();
  const today = getTodayStr();

  // Mostra apenas pendências imediatas (se houver), mantendo o Início leve e minimalista
  const immediateItems = useMemo(() => {
    const items: Array<{ id: string; title: string; meta: string; route: string; danger: boolean }> = [];

    for (const rem of data.reminders) {
      if (rem.completed) continue;
      const overdue = Boolean(rem.date && isDateOverdue(rem.date, rem.time));
      if (overdue || rem.date === today) {
        items.push({
          id: `rem-${rem.id}`,
          title: rem.title,
          meta: rem.date ? `Lembrete · ${formatShortDatePtBr(rem.date)}` : 'Lembrete',
          route: '/lembretes',
          danger: overdue,
        });
      }
    }

    for (const ev of data.calendarEvents) {
      if (ev.date === today) {
        items.push({
          id: `ev-${ev.id}`,
          title: ev.title,
          meta: `Agenda · ${ev.allDay ? 'Dia inteiro' : ev.startTime || 'Hoje'}`,
          route: '/agenda',
          danger: false,
        });
      }
    }

    for (const act of data.academicActivities) {
      if (act.status === 'Concluído' || act.status === 'Entregue' || act.status === 'Cancelado') continue;
      const refDate = act.dueDate || act.date;
      if (refDate <= today) {
        items.push({
          id: `act-${act.id}`,
          title: act.title,
          meta: `Faculdade · ${formatShortDatePtBr(refDate)}`,
          route: '/faculdade',
          danger: refDate < today,
        });
      }
    }

    return items.slice(0, 5);
  }, [data.reminders, data.calendarEvents, data.academicActivities, today]);

  if (immediateItems.length === 0) {
    return (
      <div className="minimal-home-calm">
        <p className="minimal-home-calm-text">
          Tudo em ordem. Selecione um módulo acima para começar.
        </p>
      </div>
    );
  }

  return (
    <div className="minimal-home-focus">
      <div className="minimal-focus-card">
        <div className="minimal-drawer-eyebrow" style={{ marginBottom: 10 }}>
          Atenção Imediata
        </div>
        <div className="minimal-focus-list">
          {immediateItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className="minimal-focus-row"
              onClick={() => navigate(item.route)}
            >
              <span
                className={`minimal-status-dot ${item.danger ? 'danger' : 'ok'}`}
                aria-hidden="true"
              />
              <span className="minimal-focus-title sensitive-text">{item.title}</span>
              <span className="minimal-focus-meta">{item.meta}</span>
              <ArrowUpRight size={13} color="var(--text-muted)" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
