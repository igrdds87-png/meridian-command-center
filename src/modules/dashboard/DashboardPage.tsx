import { useMemo, useState } from 'react';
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
  Zap,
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
import { formatShortDatePtBr, getTodayStr, isDateOverdue } from '../../utils/dates';

type FlowDrawerKey = 'financeiro' | 'faculdade' | 'lembretes' | 'agenda' | 'comando' | null;

function formatQuickLabel(label: string): string {
  const lower = label.trim().toLowerCase();
  if (lower === 'google drive') return 'Google Drive';
  if (lower.startsWith('cejusc')) return 'CEJUSC';
  return label;
}

function renderQuickIcon(label: string) {
  const lower = label.trim().toLowerCase();
  if (lower.includes('e-mail') || lower.includes('email') || lower.includes('gmail')) {
    return <Mail size={14} strokeWidth={1.7} />;
  }
  if (lower.includes('drive')) {
    return <HardDrive size={14} strokeWidth={1.7} />;
  }
  if (lower.includes('cejusc') || lower.includes('jusbrasil')) {
    return <Scale size={14} strokeWidth={1.7} />;
  }
  return <Link2 size={14} strokeWidth={1.7} />;
}

export function DashboardPage() {
  const { data } = useApp();
  const navigate = useNavigate();
  const [activeDrawer, setActiveDrawer] = useState<FlowDrawerKey>(null);

  const today = getTodayStr();

  // Prévia viva: Finanças (mês atual)
  const financePreview = useMemo(() => {
    const monthKey = getCurrentMonthKey();
    const income = getIncomeForMonth(data.finance.incomeConfig, monthKey);
    const items = getExpensesForMonth(data.finance.expenses, monthKey, data.finance.statuses);
    const sum = calculateMonthSummary(items, income);
    const pendingBills = sum.igorTotalCount - sum.igorPaidCount;
    return {
      hasData:
        sum.igorTotalCount > 0 ||
        sum.totalEntradas > 0 ||
        sum.cartaoItems.length > 0 ||
        sum.maeFixos.length > 0,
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
    const dueToday = active.filter((a) => (a.dueDate || a.date) <= today);
    return {
      pendingCount: active.length,
      dueTodayCount: dueToday.length,
      subjectsCount: data.academicSubjects.length,
      hasPdf: Boolean(data.officialCalendarPdf),
      next,
    };
  }, [data.academicActivities, data.academicSubjects.length, data.officialCalendarPdf, today]);

  // Prévia viva: Lembretes
  const remindersPreview = useMemo(() => {
    const active = data.reminders.filter((r) => !r.completed);
    const overdue = active.filter((r) => Boolean(r.date && isDateOverdue(r.date, r.time)));
    const topItems = [
      ...overdue,
      ...active
        .filter((r) => !overdue.includes(r))
        .sort((a, b) => (a.date || '9999-99-99').localeCompare(b.date || '9999-99-99')),
    ].slice(0, 3);
    return {
      pendingCount: active.length,
      overdueCount: overdue.length,
      topItems,
    };
  }, [data.reminders]);

  // Prévia viva: Agenda (Hoje)
  const agendaPreview = useMemo(() => {
    const todayItems: Array<{ title: string; time: string }> = [];
    for (const ev of data.calendarEvents) {
      if (ev.date === today) {
        todayItems.push({ title: ev.title, time: ev.allDay ? 'Dia inteiro' : ev.startTime });
      }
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
      items: todayItems.slice(0, 3),
    };
  }, [data.calendarEvents, data.academicActivities, data.reminders, today]);

  const hasImmediatePending =
    remindersPreview.overdueCount > 0 ||
    agendaPreview.todayCount > 0 ||
    facultyPreview.dueTodayCount > 0;

  const assistantUrl = isSafeHttpsUrl(data.userPreferences.assistantUrl)
    ? data.userPreferences.assistantUrl
    : DEFAULT_ASSISTANT_URL;

  const visibleQuickLinks = useMemo(
    () => data.appLinks.filter((l) => l.visible).sort((a, b) => a.order - b.order),
    [data.appLinks]
  );

  const toggleDrawer = (key: Exclude<FlowDrawerKey, null>) => {
    setActiveDrawer((prev) => (prev === key ? null : key));
  };

  return (
    <div className="minimal-home">
      {/* 1. STATUS MINIMALISTA LOGO ABAIXO DA DATA/HORA */}
      <div className="minimal-status-wrap">
        <button
          type="button"
          className={`minimal-status-pill ${hasImmediatePending ? 'has-pending' : 'clear'}`}
          onClick={() =>
            toggleDrawer(remindersPreview.overdueCount > 0 ? 'lembretes' : 'agenda')
          }
        >
          <span
            className={`minimal-status-dot ${hasImmediatePending ? 'danger' : 'ok'}`}
            aria-hidden="true"
          />
          <span>
            {hasImmediatePending ? 'Você tem pendências imediatas' : 'Sem pendências imediatas'}
          </span>
        </button>
      </div>

      {/* 2. LINHA HORIZONTAL DE FLUXOS + BOLINHA DE COMANDO RÁPIDO (TUDO FECHADO POR PADRÃO) */}
      <section aria-label="Painéis de fluxo" className="minimal-dock-section">
        <div className="minimal-flow-bar" role="tablist" aria-label="Módulos da Meridian">
          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'financeiro'}
            className={`minimal-flow-chip ${activeDrawer === 'financeiro' ? 'active' : ''}`}
            onClick={() => toggleDrawer('financeiro')}
          >
            <span className="minimal-flow-circle">
              <Wallet size={17} strokeWidth={1.65} />
              {financePreview.pendingBills > 0 && (
                <span className="minimal-chip-dot bronze" aria-hidden="true" />
              )}
            </span>
            <span className="minimal-flow-label">Finanças</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'faculdade'}
            className={`minimal-flow-chip ${activeDrawer === 'faculdade' ? 'active' : ''}`}
            onClick={() => toggleDrawer('faculdade')}
          >
            <span className="minimal-flow-circle">
              <GraduationCap size={17} strokeWidth={1.65} />
            </span>
            <span className="minimal-flow-label">Faculdade</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'lembretes'}
            className={`minimal-flow-chip ${activeDrawer === 'lembretes' ? 'active' : ''}`}
            onClick={() => toggleDrawer('lembretes')}
          >
            <span className="minimal-flow-circle">
              <CheckSquare size={17} strokeWidth={1.65} />
              {remindersPreview.overdueCount > 0 && (
                <span className="minimal-chip-dot danger" aria-hidden="true" />
              )}
            </span>
            <span className="minimal-flow-label">Lembretes</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'agenda'}
            className={`minimal-flow-chip ${activeDrawer === 'agenda' ? 'active' : ''}`}
            onClick={() => toggleDrawer('agenda')}
          >
            <span className="minimal-flow-circle">
              <Calendar size={17} strokeWidth={1.65} />
              {agendaPreview.todayCount > 0 && (
                <span className="minimal-chip-dot bronze" aria-hidden="true" />
              )}
            </span>
            <span className="minimal-flow-label">Agenda</span>
          </button>

          <span className="minimal-flow-divider" aria-hidden="true" />

          {/* Bolinha do Comando Rápido ao lado */}
          <button
            type="button"
            role="tab"
            aria-selected={activeDrawer === 'comando'}
            aria-label="Comando Rápido"
            title="Comando Rápido"
            className={`minimal-flow-chip minimal-quick-orb ${activeDrawer === 'comando' ? 'active' : ''}`}
            onClick={() => toggleDrawer('comando')}
          >
            <span className="minimal-flow-circle quick-orb-circle">
              <Zap size={16} strokeWidth={1.7} />
            </span>
            <span className="minimal-flow-label">Atalhos</span>
          </button>
        </div>

        {/* 3. PAINEL EXPANSÍVEL COM TRANSIÇÃO SUAVE PUXANDO PARA BAIXO */}
        <div className={`minimal-drawer-shell ${activeDrawer ? 'open' : ''}`}>
          <div className="minimal-drawer-inner">
            {activeDrawer === 'financeiro' && (
              <div className="minimal-drawer-card">
                <div className="minimal-drawer-head">
                  <div>
                    <div className="minimal-drawer-eyebrow">Finanças</div>
                    <div className="minimal-drawer-title sensitive-text">
                      {financePreview.hasData
                        ? `Saldo previsto: ${formatCurrency(financePreview.saldoPrevisto)}`
                        : 'Organize receitas, despesas e cartões'}
                    </div>
                    {financePreview.hasData && (
                      <div className="minimal-drawer-sub sensitive-text">
                        {financePreview.pendingBills > 0
                          ? `${financePreview.pendingBills} conta(s) pendente(s) · Falta pagar ${formatCurrency(financePreview.totalPendente)}`
                          : 'Todas as contas do mês em dia'}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => navigate('/financeiro')}
                  >
                    <span>Abrir Finanças</span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}

            {activeDrawer === 'faculdade' && (
              <div className="minimal-drawer-card">
                <div className="minimal-drawer-head">
                  <div>
                    <div className="minimal-drawer-eyebrow">
                      Faculdade {facultyPreview.hasPdf ? '· PDF na nuvem' : ''}
                    </div>
                    <div className="minimal-drawer-title sensitive-text">
                      {facultyPreview.next
                        ? `${facultyPreview.next.title} (${formatShortDatePtBr(
                            facultyPreview.next.dueDate || facultyPreview.next.date
                          )})`
                        : 'Nenhuma atividade pendente'}
                    </div>
                    <div className="minimal-drawer-sub">
                      {facultyPreview.subjectsCount} disciplina(s) · {facultyPreview.pendingCount}{' '}
                      atividade(s) em aberto
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => navigate('/faculdade')}
                  >
                    <span>Abrir Faculdade</span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}

            {activeDrawer === 'lembretes' && (
              <div className="minimal-drawer-card">
                <div className="minimal-drawer-head">
                  <div>
                    <div className="minimal-drawer-eyebrow">
                      Lembretes
                      {remindersPreview.overdueCount > 0
                        ? ` · ${remindersPreview.overdueCount} atrasado(s)`
                        : ''}
                    </div>
                    <div className="minimal-drawer-title">
                      {remindersPreview.pendingCount > 0
                        ? `${remindersPreview.pendingCount} lembrete(s) pendente(s)`
                        : 'Tudo concluído'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => navigate('/lembretes')}
                  >
                    <span>Abrir Lembretes</span>
                    <ChevronRight size={15} />
                  </button>
                </div>

                {remindersPreview.topItems.length > 0 && (
                  <div className="minimal-drawer-list">
                    {remindersPreview.topItems.map((rem) => {
                      const overdue = Boolean(rem.date && isDateOverdue(rem.date, rem.time));
                      return (
                        <div key={rem.id} className="minimal-drawer-item sensitive-text">
                          <span
                            className={`minimal-status-dot ${overdue ? 'danger' : 'ok'}`}
                            aria-hidden="true"
                          />
                          <span style={{ flex: 1 }}>{rem.title}</span>
                          {rem.date && (
                            <span
                              style={{
                                fontSize: '0.75rem',
                                color: overdue ? 'var(--status-danger)' : 'var(--text-muted)',
                              }}
                            >
                              {formatShortDatePtBr(rem.date)}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeDrawer === 'agenda' && (
              <div className="minimal-drawer-card">
                <div className="minimal-drawer-head">
                  <div>
                    <div className="minimal-drawer-eyebrow">Agenda</div>
                    <div className="minimal-drawer-title">
                      {agendaPreview.todayCount > 0
                        ? `${agendaPreview.todayCount} compromisso(s) hoje`
                        : 'Dia livre hoje'}
                    </div>
                    <div className="minimal-drawer-sub">
                      Compromissos, Finanças, Faculdade e Lembretes unificados
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => navigate('/agenda')}
                  >
                    <span>Abrir Agenda</span>
                    <ChevronRight size={15} />
                  </button>
                </div>

                {agendaPreview.items.length > 0 && (
                  <div className="minimal-drawer-list">
                    {agendaPreview.items.map((item, idx) => (
                      <div key={idx} className="minimal-drawer-item sensitive-text">
                        <span className="minimal-status-dot ok" aria-hidden="true" />
                        <span style={{ flex: 1 }}>{item.title}</span>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {item.time}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeDrawer === 'comando' && (
              <div className="minimal-drawer-card">
                <div className="minimal-drawer-head" style={{ marginBottom: 12 }}>
                  <div className="minimal-drawer-eyebrow" style={{ margin: 0 }}>
                    Comando Rápido
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ minHeight: 26, padding: '0 6px', fontSize: '0.72rem' }}
                    onClick={() => navigate('/configuracoes')}
                  >
                    Personalizar
                  </button>
                </div>

                <div className="command-rail minimal-command-rail">
                  <a
                    href={assistantUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="command-pill command-pill-featured"
                  >
                    <Sparkles size={14} strokeWidth={1.75} color="var(--accent-bronze)" />
                    <span>Assistente</span>
                    <ArrowUpRight size={12} color="var(--text-muted)" />
                  </a>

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
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
