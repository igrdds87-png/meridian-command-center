import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Calendar,
  CheckSquare,
  ChevronRight,
  GraduationCap,
  HardDrive,
  Link2,
  Mail,
  Scale,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { FINANCIAL_APP_URL } from '../../database/db';
import { isSafeHttpsUrl } from '../../services/urlValidation';
import { formatShortDatePtBr, getNowTimeStr, getTodayStr, isDateOverdue } from '../../utils/dates';

function formatQuickLabel(label: string): string {
  const lower = label.trim().toLowerCase();
  if (lower === 'google drive') return 'Drive';
  if (lower.startsWith('cejusc')) return 'CEJUSC';
  return label;
}

function renderQuickIcon(label: string) {
  const lower = label.trim().toLowerCase();
  if (lower.includes('e-mail') || lower.includes('email') || lower.includes('gmail')) {
    return <Mail size={15} strokeWidth={1.7} color="var(--text-secondary)" />;
  }
  if (lower.includes('drive')) {
    return <HardDrive size={15} strokeWidth={1.7} color="var(--text-secondary)" />;
  }
  if (lower.includes('cejusc')) {
    return <Scale size={15} strokeWidth={1.7} color="var(--text-secondary)" />;
  }
  return <Link2 size={15} strokeWidth={1.7} color="var(--text-secondary)" />;
}

export function DashboardPage() {
  const { data } = useApp();
  const navigate = useNavigate();

  const today = getTodayStr();
  const nowTime = getNowTimeStr();

  // Próximo compromisso ou prazo mais urgente
  const mostUrgent = useMemo(() => {
    const candidates: Array<{
      title: string;
      date: string;
      time: string;
      origin: string;
      route: string;
    }> = [];

    for (const ev of data.calendarEvents) {
      if (ev.date > today || (ev.date === today && (ev.allDay || !ev.startTime || ev.startTime >= nowTime))) {
        candidates.push({
          title: ev.title,
          date: ev.date,
          time: ev.allDay ? 'Dia inteiro' : ev.startTime || '',
          origin: ev.category,
          route: '/agenda',
        });
      }
    }

    for (const act of data.academicActivities) {
      if (act.status === 'Concluído' || act.status === 'Entregue' || act.status === 'Cancelado') continue;
      const refDate = act.dueDate || act.date;
      if (refDate > today || (refDate === today && (!act.time || act.time >= nowTime))) {
        candidates.push({
          title: act.title,
          date: refDate,
          time: act.time || '',
          origin: `Faculdade · ${act.type}`,
          route: '/faculdade',
        });
      }
    }

    for (const rem of data.reminders) {
      if (rem.completed || !rem.date) continue;
      if (rem.date > today || (rem.date === today && (!rem.time || rem.time >= nowTime))) {
        candidates.push({
          title: rem.title,
          date: rem.date,
          time: rem.time || '',
          origin: 'Lembrete',
          route: '/lembretes',
        });
      }
    }

    candidates.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.time || '99:99').localeCompare(b.time || '99:99');
    });

    return candidates[0] || null;
  }, [data.calendarEvents, data.academicActivities, data.reminders, today, nowTime]);

  const { pendingRemindersCount, overdueRemindersCount } = useMemo(() => {
    let pending = 0;
    let overdue = 0;
    for (const r of data.reminders) {
      if (r.completed) continue;
      pending += 1;
      if (r.date && isDateOverdue(r.date, r.time)) overdue += 1;
    }
    return { pendingRemindersCount: pending, overdueRemindersCount: overdue };
  }, [data.reminders]);

  const upcomingAcademicCount = useMemo(
    () =>
      data.academicActivities.filter(
        (a) =>
          a.status !== 'Concluído' &&
          a.status !== 'Entregue' &&
          a.status !== 'Cancelado' &&
          (a.dueDate || a.date) >= today
      ).length,
    [data.academicActivities, today]
  );

  const todayAgendaCount = useMemo(() => {
    let total = 0;
    for (const ev of data.calendarEvents) {
      if (ev.date === today) total += 1;
    }
    for (const act of data.academicActivities) {
      if (act.status !== 'Cancelado' && act.date === today) total += 1;
    }
    for (const rem of data.reminders) {
      if (!rem.completed && rem.date === today) total += 1;
    }
    return total;
  }, [data.calendarEvents, data.academicActivities, data.reminders, today]);

  const assistantUrl = data.userPreferences.assistantUrl;
  const hasAssistantUrl = isSafeHttpsUrl(assistantUrl);
  const visibleQuickLinks = useMemo(
    () => data.appLinks.filter((l) => l.visible).sort((a, b) => a.order - b.order),
    [data.appLinks]
  );

  return (
    <div>
      {/* 1. CARD PRINCIPAL DE STATUS — FOCO IMEDIATO */}
      <section aria-label="Foco imediato">
        <div className="hero-focus-card">
          <button
            type="button"
            className="hero-focus-top"
            onClick={() => navigate(mostUrgent ? mostUrgent.route : '/agenda')}
          >
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="hero-focus-eyebrow">
                <span className={`hero-focus-dot ${mostUrgent ? 'urgent' : ''}`} aria-hidden="true" />
                <span>{mostUrgent ? `Próximo · ${mostUrgent.origin}` : 'Status atual'}</span>
              </div>
              <div className="hero-focus-title sensitive-text">
                {mostUrgent ? mostUrgent.title : 'Agenda e prazos em dia'}
              </div>
            </div>

            <div className="hero-focus-right">
              {mostUrgent ? (
                <span className="hero-focus-time-pill">
                  {formatShortDatePtBr(mostUrgent.date)}
                  {mostUrgent.time ? ` · ${mostUrgent.time}` : ''}
                </span>
              ) : (
                <span className="badge badge-success">Livre</span>
              )}
              <ChevronRight size={16} color="var(--text-muted)" />
            </div>
          </button>

          <div className="hero-focus-footer">
            <button
              type="button"
              className="hero-counter-pill"
              onClick={() => navigate('/lembretes')}
            >
              <CheckSquare size={13} strokeWidth={1.8} />
              <span>
                <strong>{pendingRemindersCount}</strong>{' '}
                {pendingRemindersCount === 1 ? 'lembrete pendente' : 'lembretes pendentes'}
              </span>
            </button>

            <button
              type="button"
              className="hero-counter-pill"
              onClick={() => navigate('/faculdade')}
            >
              <GraduationCap size={13} strokeWidth={1.8} />
              <span>
                <strong>{upcomingAcademicCount}</strong>{' '}
                {upcomingAcademicCount === 1 ? 'atividade próxima' : 'atividades próximas'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. BENTO GRID ASSIMÉTRICO — MEUS APLICATIVOS */}
      <section aria-label="Meus aplicativos">
        <p className="section-label">Meus Aplicativos</p>

        {/* Linha 1: Destaque Duplo — Sistemas Externos (2 colunas no celular e desktop) */}
        <div className="bento-external-grid">
          {hasAssistantUrl ? (
            <a
              href={assistantUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="bento-card bento-card-featured"
            >
              <div className="bento-card-head">
                <span className="bento-icon-box">
                  <Sparkles size={19} strokeWidth={1.7} />
                </span>
                <span className="bento-trailing" aria-hidden="true">
                  <ArrowUpRight size={17} strokeWidth={1.75} />
                </span>
              </div>
              <span className="bento-card-title">Assistente</span>
            </a>
          ) : (
            <button
              type="button"
              className="bento-card bento-card-featured"
              onClick={() => navigate('/configuracoes')}
            >
              <div className="bento-card-head">
                <span className="bento-icon-box">
                  <Sparkles size={19} strokeWidth={1.7} />
                </span>
                <span className="bento-trailing">
                  <span className="bento-subtle-dot" aria-hidden="true" />
                  <span>Configurar</span>
                </span>
              </div>
              <span className="bento-card-title">Assistente</span>
            </button>
          )}

          <a
            href={FINANCIAL_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="bento-card bento-card-featured"
          >
            <div className="bento-card-head">
              <span className="bento-icon-box">
                <Wallet size={19} strokeWidth={1.7} />
              </span>
              <span className="bento-trailing" aria-hidden="true">
                <ArrowUpRight size={17} strokeWidth={1.75} />
              </span>
            </div>
            <span className="bento-card-title">Financeiro</span>
          </a>
        </div>

        {/* Linha 2: Módulos Internos (3 cols desktop / 2+1 largo mobile) */}
        <div className="bento-internal-grid">
          <button
            type="button"
            className="bento-card"
            onClick={() => navigate('/faculdade')}
          >
            <div className="bento-card-head">
              <span className="bento-icon-box">
                <GraduationCap size={19} strokeWidth={1.7} />
              </span>
              {upcomingAcademicCount > 0 && (
                <span className="bento-count-badge">{upcomingAcademicCount}</span>
              )}
            </div>
            <span className="bento-card-title">Faculdade</span>
          </button>

          <button
            type="button"
            className="bento-card"
            onClick={() => navigate('/lembretes')}
          >
            <div className="bento-card-head">
              <span className="bento-icon-box">
                <CheckSquare size={19} strokeWidth={1.7} />
              </span>
              {pendingRemindersCount > 0 && (
                <span className={`bento-count-badge ${overdueRemindersCount > 0 ? 'danger' : ''}`}>
                  {pendingRemindersCount}
                </span>
              )}
            </div>
            <span className="bento-card-title">Lembretes</span>
          </button>

          <button
            type="button"
            className="bento-card"
            onClick={() => navigate('/agenda')}
          >
            <div className="bento-card-head">
              <span className="bento-icon-box">
                <Calendar size={19} strokeWidth={1.7} />
              </span>
              {todayAgendaCount > 0 && (
                <span className="bento-count-badge">{todayAgendaCount}</span>
              )}
            </div>
            <span className="bento-card-title">Agenda</span>
          </button>
        </div>
      </section>

      {/* 3. ACESSO RÁPIDO PERFEITAMENTE ENCAIXADO (SEM CORTES E SEM SCROLLBAR) */}
      <section aria-label="Acesso rápido">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 10,
          }}
        >
          <p className="section-label" style={{ margin: 0 }}>
            Acesso Rápido
          </p>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ minHeight: 30, padding: '0 6px', fontSize: '0.75rem' }}
            onClick={() => navigate('/configuracoes')}
          >
            Personalizar
          </button>
        </div>

        <div
          className="quick-links-grid"
          style={{
            gridTemplateColumns: `repeat(${Math.min(Math.max(visibleQuickLinks.length, 1), 3)}, minmax(0, 1fr))`,
          }}
        >
          {visibleQuickLinks.map((link) => {
            const valid = isSafeHttpsUrl(link.url);
            const shortLabel = formatQuickLabel(link.label);
            if (valid) {
              return (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="quick-tile"
                  title={link.label}
                >
                  {renderQuickIcon(link.label)}
                  <span className="quick-tile-label">{shortLabel}</span>
                </a>
              );
            }
            return (
              <button
                key={link.id}
                type="button"
                className="quick-tile"
                style={{ borderStyle: 'dashed', color: 'var(--text-secondary)' }}
                onClick={() => navigate('/configuracoes')}
                title="Configurar URL nas Configurações"
              >
                {renderQuickIcon(link.label)}
                <span className="quick-tile-label">{shortLabel}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
