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
import { DEFAULT_ASSISTANT_URL } from '../../database/db';
import {
  calculateMonthSummary,
  formatCurrency,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../finance/financeEngine';
import { isSafeHttpsUrl } from '../../services/urlValidation';
import { formatShortDatePtBr, getNowTimeStr, getTodayStr, isDateOverdue } from '../../utils/dates';

function formatQuickLabel(label: string): string {
  const lower = label.trim().toLowerCase();
  if (lower === 'google drive') return 'Google Drive';
  if (lower.startsWith('cejusc')) return 'CEJUSC';
  return label;
}

function renderQuickIcon(label: string) {
  const lower = label.trim().toLowerCase();
  if (lower.includes('e-mail') || lower.includes('email') || lower.includes('gmail')) {
    return <Mail size={15} strokeWidth={1.7} />;
  }
  if (lower.includes('drive')) {
    return <HardDrive size={15} strokeWidth={1.7} />;
  }
  if (lower.includes('cejusc')) {
    return <Scale size={15} strokeWidth={1.7} />;
  }
  return <Link2 size={15} strokeWidth={1.7} />;
}

export function DashboardPage() {
  const { data } = useApp();
  const navigate = useNavigate();

  const today = getTodayStr();
  const nowTime = getNowTimeStr();

  // Radar do Dia — próximo item mais urgente em toda a central
  const radarNext = useMemo(() => {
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
          origin: `Agenda · ${ev.category}`,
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

  // Prévia viva: Finanças (mês atual)
  const financePreview = useMemo(() => {
    const monthKey = getCurrentMonthKey();
    const income = getIncomeForMonth(data.finance.incomeConfig, monthKey);
    const items = getExpensesForMonth(data.finance.expenses, monthKey, data.finance.statuses);
    const sum = calculateMonthSummary(items, income);
    const pendingBills = sum.igorTotalCount - sum.igorPaidCount;
    return {
      hasData: sum.igorTotalCount > 0 || sum.totalEntradas > 0 || sum.cartaoItems.length > 0 || sum.maeFixos.length > 0,
      saldoPrevisto: sum.saldoPrevisto,
      pendingBills,
      totalPendente: sum.totalIgorPendente,
    };
  }, [data.finance]);

  // Prévia viva: Faculdade
  const facultyPreview = useMemo(() => {
    const active = data.academicActivities
      .filter((a) => a.status !== 'Concluído' && a.status !== 'Entregue' && a.status !== 'Cancelado')
      .sort((a, b) => ((a.dueDate || a.date) < (b.dueDate || b.date) ? -1 : 1));
    const next = active.find((a) => (a.dueDate || a.date) >= today) || active[0] || null;
    return {
      pendingCount: active.length,
      subjectsCount: data.academicSubjects.length,
      hasPdf: Boolean(data.officialCalendarPdf),
      next,
    };
  }, [data.academicActivities, data.academicSubjects.length, data.officialCalendarPdf, today]);

  // Prévia viva: Lembretes
  const remindersPreview = useMemo(() => {
    const active = data.reminders.filter((r) => !r.completed);
    const overdue = active.filter((r) => Boolean(r.date && isDateOverdue(r.date, r.time)));
    const top =
      overdue[0] ||
      [...active].sort((a, b) => (a.date || '9999-99-99').localeCompare(b.date || '9999-99-99'))[0] ||
      null;
    return {
      pendingCount: active.length,
      overdueCount: overdue.length,
      listsCount: data.reminderLists.length,
      top,
    };
  }, [data.reminders, data.reminderLists.length]);

  // Prévia viva: Agenda (Hoje + próximo compromisso)
  const agendaPreview = useMemo(() => {
    const todayItems: Array<{ title: string; time: string }> = [];
    for (const ev of data.calendarEvents) {
      if (ev.date === today) todayItems.push({ title: ev.title, time: ev.allDay ? 'Dia inteiro' : ev.startTime });
    }
    for (const act of data.academicActivities) {
      if (act.status !== 'Cancelado' && act.date === today) {
        todayItems.push({ title: act.title, time: act.time || 'Hoje' });
      }
    }
    for (const rem of data.reminders) {
      if (!rem.completed && rem.date === today) {
        todayItems.push({ title: rem.title, time: rem.time || 'Hoje' });
      }
    }
    todayItems.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    return {
      todayCount: todayItems.length,
      firstToday: todayItems[0] || null,
    };
  }, [data.calendarEvents, data.academicActivities, data.reminders, today]);

  const assistantUrl = isSafeHttpsUrl(data.userPreferences.assistantUrl)
    ? data.userPreferences.assistantUrl
    : DEFAULT_ASSISTANT_URL;

  const visibleQuickLinks = useMemo(
    () => data.appLinks.filter((l) => l.visible).sort((a, b) => a.order - b.order),
    [data.appLinks]
  );

  return (
    <div>
      {/* 1. RADAR DO DIA — FOCO IMEDIATO COM LINHA DE TEMPO LIMPA */}
      <section aria-label="Radar do Dia" style={{ marginBottom: 26 }}>
        <button
          type="button"
          className="radar-panel"
          onClick={() => navigate(radarNext ? radarNext.route : '/agenda')}
        >
          <span className={`radar-rail ${radarNext ? 'active' : 'clear'}`} aria-hidden="true" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="radar-eyebrow">
              <span>Radar do Dia</span>
              <span aria-hidden="true">·</span>
              <span>{radarNext ? radarNext.origin : 'Sem pendências imediatas'}</span>
            </div>
            <div className="radar-title sensitive-text">
              {radarNext ? radarNext.title : 'Agenda e prazos em dia'}
            </div>
          </div>

          <div className="radar-meta">
            {radarNext && (
              <span className="radar-time-tag">
                {formatShortDatePtBr(radarNext.date)}
                {radarNext.time ? ` · ${radarNext.time}` : ''}
              </span>
            )}
            <ChevronRight size={16} color="var(--text-muted)" />
          </div>
        </button>
      </section>

      {/* 2. FAIXA DE COMANDO RÁPIDO — PÍLULAS GLASS DE ACESSO DIRETO */}
      <section aria-label="Comando rápido" style={{ marginBottom: 28 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 10,
          }}
        >
          <p className="section-label" style={{ margin: 0 }}>
            Comando Rápido
          </p>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ minHeight: 28, padding: '0 6px', fontSize: '0.74rem' }}
            onClick={() => navigate('/configuracoes')}
          >
            Personalizar
          </button>
        </div>

        <div className="command-rail">
          {/* Assistente (padrão Gemini, editável) */}
          <a
            href={assistantUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="command-pill command-pill-featured"
          >
            <Sparkles size={15} strokeWidth={1.75} color="var(--accent-bronze)" />
            <span>Assistente</span>
            <ArrowUpRight size={13} color="var(--text-muted)" />
          </a>

          {/* Atalhos diretos configuráveis (E-mail, Google Drive, CEJUSC, etc.) */}
          {visibleQuickLinks.map((link) => {
            const valid = isSafeHttpsUrl(link.url);
            const label = formatQuickLabel(link.label);
            if (valid) {
              return (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="command-pill"
                  title={link.label}
                >
                  <span style={{ color: 'var(--text-secondary)', display: 'inline-flex' }}>
                    {renderQuickIcon(link.label)}
                  </span>
                  <span>{label}</span>
                  <ArrowUpRight size={12} color="var(--text-muted)" />
                </a>
              );
            }
            return (
              <button
                key={link.id}
                type="button"
                className="command-pill"
                style={{ borderStyle: 'dashed' }}
                onClick={() => navigate('/configuracoes')}
              >
                <span style={{ color: 'var(--text-muted)', display: 'inline-flex' }}>
                  {renderQuickIcon(link.label)}
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. PAINÉIS DE FLUXO — FAIXAS HORIZONTAIS COM PRÉVIA VIVA (SEM QUADRADINHOS) */}
      <section aria-label="Fluxos da central">
        <p className="section-label">Painéis de Fluxo</p>

        <div className="flow-stack">
          {/* Fluxo 1: Finanças (100% nativo na Central de Comando) */}
          <button type="button" className="flow-row" onClick={() => navigate('/financeiro')}>
            <span className="flow-icon">
              <Wallet size={19} strokeWidth={1.7} />
            </span>

            <div className="flow-body">
              <div className="flow-title-line">
                <span className="flow-title">Finanças</span>
              </div>
              <div className="flow-preview">
                {financePreview.hasData
                  ? `Saldo previsto: ${formatCurrency(financePreview.saldoPrevisto)}${
                      financePreview.pendingBills > 0
                        ? ` · Falta pagar ${formatCurrency(financePreview.totalPendente)}`
                        : ' · Contas do mês em dia'
                    }`
                  : 'Orçamento mensal, contas fixas, parcelas e cartão'}
              </div>
            </div>

            <div className="flow-trailing">
              {financePreview.pendingBills > 0 && (
                <span className="flow-count">{financePreview.pendingBills}</span>
              )}
              <ChevronRight size={17} color="var(--text-muted)" />
            </div>
          </button>

          {/* Fluxo 2: Faculdade */}
          <button type="button" className="flow-row" onClick={() => navigate('/faculdade')}>
            <span className="flow-icon">
              <GraduationCap size={19} strokeWidth={1.7} />
            </span>

            <div className="flow-body">
              <div className="flow-title-line">
                <span className="flow-title">Faculdade</span>
                {facultyPreview.hasPdf && <span className="badge">PDF oficial</span>}
              </div>
              <div className="flow-preview sensitive-text">
                {facultyPreview.next
                  ? `Próximo: ${facultyPreview.next.title} · ${formatShortDatePtBr(
                      facultyPreview.next.dueDate || facultyPreview.next.date
                    )}`
                  : facultyPreview.subjectsCount > 0
                    ? `${facultyPreview.subjectsCount} ${
                        facultyPreview.subjectsCount === 1 ? 'disciplina cadastrada' : 'disciplinas cadastradas'
                      } · Nenhuma pendência`
                    : 'Organize disciplinas, prazos e o PDF do calendário acadêmico'}
              </div>
            </div>

            <div className="flow-trailing">
              {facultyPreview.pendingCount > 0 && (
                <span className="flow-count">{facultyPreview.pendingCount}</span>
              )}
              <ChevronRight size={17} color="var(--text-muted)" />
            </div>
          </button>

          {/* Fluxo 2: Lembretes */}
          <button type="button" className="flow-row" onClick={() => navigate('/lembretes')}>
            <span className="flow-icon">
              <CheckSquare size={19} strokeWidth={1.7} />
            </span>

            <div className="flow-body">
              <div className="flow-title-line">
                <span className="flow-title">Lembretes</span>
                {remindersPreview.overdueCount > 0 && (
                  <span className="badge badge-danger">
                    {remindersPreview.overdueCount}{' '}
                    {remindersPreview.overdueCount === 1 ? 'atrasado' : 'atrasados'}
                  </span>
                )}
              </div>
              <div
                className="flow-preview sensitive-text"
                style={remindersPreview.overdueCount > 0 ? { color: 'var(--status-danger)' } : undefined}
              >
                {remindersPreview.top
                  ? `${remindersPreview.top.title}${
                      remindersPreview.top.date ? ` · ${formatShortDatePtBr(remindersPreview.top.date)}` : ''
                    }`
                  : remindersPreview.listsCount > 0
                    ? `${remindersPreview.listsCount} ${
                        remindersPreview.listsCount === 1 ? 'lista ativa' : 'listas ativas'
                      } · Tudo concluído`
                    : 'Crie suas listas personalizadas e lembretes recorrentes'}
              </div>
            </div>

            <div className="flow-trailing">
              {remindersPreview.pendingCount > 0 && (
                <span
                  className={`flow-count ${remindersPreview.overdueCount > 0 ? 'danger' : ''}`}
                >
                  {remindersPreview.pendingCount}
                </span>
              )}
              <ChevronRight size={17} color="var(--text-muted)" />
            </div>
          </button>

          {/* Fluxo 3: Agenda */}
          <button type="button" className="flow-row" onClick={() => navigate('/agenda')}>
            <span className="flow-icon">
              <Calendar size={19} strokeWidth={1.7} />
            </span>

            <div className="flow-body">
              <div className="flow-title-line">
                <span className="flow-title">Agenda</span>
                {agendaPreview.todayCount > 0 && (
                  <span className="badge badge-accent">Hoje</span>
                )}
              </div>
              <div className="flow-preview sensitive-text">
                {agendaPreview.firstToday
                  ? `${agendaPreview.firstToday.time ? `${agendaPreview.firstToday.time} · ` : ''}${
                      agendaPreview.firstToday.title
                    }`
                  : 'Dia livre · Compromissos, Finanças, Faculdade e Lembretes unificados'}
              </div>
            </div>

            <div className="flow-trailing">
              {agendaPreview.todayCount > 0 && (
                <span className="flow-count">{agendaPreview.todayCount}</span>
              )}
              <ChevronRight size={17} color="var(--text-muted)" />
            </div>
          </button>
        </div>
      </section>
    </div>
  );
}
