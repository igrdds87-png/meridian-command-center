import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  CheckSquare,
  ChevronRight,
  Clock,
  ExternalLink,
  GraduationCap,
  Link2,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { FINANCIAL_APP_URL } from '../../database/db';
import { isSafeHttpsUrl } from '../../services/urlValidation';
import { formatShortDatePtBr, getNowTimeStr, getTodayStr } from '../../utils/dates';

export function DashboardPage() {
  const { data } = useApp();
  const navigate = useNavigate();

  const today = getTodayStr();
  const nowTime = getNowTimeStr();

  // Próximo compromisso ou prazo mais urgente (Agenda + Faculdade + Lembretes com data)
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

  const pendingRemindersCount = useMemo(
    () => data.reminders.filter((r) => !r.completed).length,
    [data.reminders]
  );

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

  const assistantUrl = data.userPreferences.assistantUrl;
  const hasAssistantUrl = isSafeHttpsUrl(assistantUrl);
  const visibleQuickLinks = useMemo(
    () => data.appLinks.filter((l) => l.visible).sort((a, b) => a.order - b.order),
    [data.appLinks]
  );

  return (
    <div>
      {/* Resumo Editorial Enxuto — apenas o próximo item urgente + pílulas rápidas clicáveis */}
      <section aria-label="Resumo rápido" style={{ marginBottom: 28 }}>
        <div className="card editorial-summary-bar">
          <button
            type="button"
            className="editorial-summary-focus"
            onClick={() => navigate(mostUrgent ? mostUrgent.route : '/agenda')}
          >
            <span className="editorial-summary-icon">
              <Clock size={16} />
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="editorial-summary-eyebrow">
                {mostUrgent ? `Próximo · ${mostUrgent.origin}` : 'Próximo compromisso ou prazo'}
              </div>
              <div className="editorial-summary-title sensitive-text">
                {mostUrgent ? mostUrgent.title : 'Agenda e prazos em dia'}
              </div>
              {mostUrgent && (
                <div className="editorial-summary-meta">
                  {formatShortDatePtBr(mostUrgent.date)}
                  {mostUrgent.time ? ` · ${mostUrgent.time}` : ''}
                </div>
              )}
            </div>
            <ChevronRight size={16} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          </button>

          <div className="editorial-summary-pills">
            <button
              type="button"
              className="summary-stat-pill"
              onClick={() => navigate('/lembretes')}
            >
              <CheckSquare size={14} />
              <span>
                <strong>{pendingRemindersCount}</strong>{' '}
                {pendingRemindersCount === 1 ? 'lembrete' : 'lembretes'}
              </span>
            </button>

            <button
              type="button"
              className="summary-stat-pill"
              onClick={() => navigate('/faculdade')}
            >
              <GraduationCap size={14} />
              <span>
                <strong>{upcomingAcademicCount}</strong>{' '}
                {upcomingAcademicCount === 1 ? 'atividade' : 'atividades'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Meus Aplicativos — Protagonismo visual (3+2 no Desktop / Lista compacta no Celular) */}
      <section aria-label="Meus aplicativos">
        <p className="section-label">Meus Aplicativos</p>

        <div className="apps-grid-top">
          {/* Card 1: Assistente */}
          {hasAssistantUrl ? (
            <a
              href={assistantUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="card-interactive app-module-card"
            >
              <div className="app-card-top">
                <span className="app-card-icon">
                  <Sparkles size={20} />
                </span>
                <span className="app-card-mobile-trailing">
                  <ExternalLink size={16} />
                </span>
              </div>
              <div className="app-card-body">
                <span className="app-card-title">Assistente</span>
                <span className="app-card-desc">Acesso direto ao assistente independente</span>
              </div>
            </a>
          ) : (
            <button
              type="button"
              className="card-interactive app-module-card"
              onClick={() => navigate('/configuracoes')}
            >
              <div className="app-card-top">
                <span className="app-card-icon">
                  <Sparkles size={20} />
                </span>
                <span className="app-card-mobile-trailing">
                  <span className="badge">Não configurado</span>
                </span>
              </div>
              <div className="app-card-body">
                <span className="app-card-title">Assistente</span>
                <span className="app-card-desc">Definir endereço nas Configurações</span>
              </div>
            </button>
          )}

          {/* Card 2: Financeiro */}
          <a
            href={FINANCIAL_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="card-interactive app-module-card"
          >
            <div className="app-card-top">
              <span className="app-card-icon">
                <Wallet size={20} />
              </span>
              <span className="app-card-mobile-trailing">
                <ExternalLink size={16} />
              </span>
            </div>
            <div className="app-card-body">
              <span className="app-card-title">Financeiro</span>
              <span className="app-card-desc">Controle mensal de contas e despesas</span>
            </div>
          </a>

          {/* Card 3: Faculdade */}
          <button
            type="button"
            className="card-interactive app-module-card"
            onClick={() => navigate('/faculdade')}
          >
            <div className="app-card-top">
              <span className="app-card-icon">
                <GraduationCap size={20} />
              </span>
              <span className="app-card-mobile-trailing">
                <ChevronRight size={17} />
              </span>
            </div>
            <div className="app-card-body">
              <span className="app-card-title">Faculdade</span>
              <span className="app-card-desc">Disciplinas, prazos, calendário e PDF oficial</span>
            </div>
          </button>
        </div>

        <div className="apps-grid-bottom">
          {/* Card 4: Lembretes */}
          <button
            type="button"
            className="card-interactive app-module-card"
            onClick={() => navigate('/lembretes')}
          >
            <div className="app-card-top">
              <span className="app-card-icon">
                <CheckSquare size={20} />
              </span>
              <span className="app-card-mobile-trailing">
                {pendingRemindersCount > 0 && (
                  <span className="badge badge-danger">{pendingRemindersCount}</span>
                )}
                <ChevronRight size={17} />
              </span>
            </div>
            <div className="app-card-body">
              <span className="app-card-title">Lembretes</span>
              <span className="app-card-desc">Listas personalizadas e repetições flexíveis</span>
            </div>
          </button>

          {/* Card 5: Agenda */}
          <button
            type="button"
            className="card-interactive app-module-card"
            onClick={() => navigate('/agenda')}
          >
            <div className="app-card-top">
              <span className="app-card-icon">
                <Calendar size={20} />
              </span>
              <span className="app-card-mobile-trailing">
                <ChevronRight size={17} />
              </span>
            </div>
            <div className="app-card-body">
              <span className="app-card-title">Agenda</span>
              <span className="app-card-desc">Calendário mensal unificado de toda a rotina</span>
            </div>
          </button>
        </div>
      </section>

      {/* Acesso Rápido */}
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
            style={{ minHeight: 32, padding: '0 8px', fontSize: '0.76rem' }}
            onClick={() => navigate('/configuracoes')}
          >
            Personalizar
          </button>
        </div>

        <div className="quick-links-strip">
          {visibleQuickLinks.map((link) => {
            const valid = isSafeHttpsUrl(link.url);
            if (valid) {
              return (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="quick-chip"
                >
                  <Link2 size={14} color="var(--text-secondary)" />
                  <span>{link.label}</span>
                  <ExternalLink size={13} color="var(--text-muted)" />
                </a>
              );
            }
            return (
              <button
                key={link.id}
                type="button"
                className="quick-chip pending"
                onClick={() => navigate('/configuracoes')}
                title="Configurar URL nas Configurações"
              >
                <Link2 size={14} color="var(--text-muted)" />
                <span>{link.label}</span>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  Definir URL
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
