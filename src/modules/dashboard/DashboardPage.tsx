import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Calendar,
  CheckSquare,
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
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../finance/financeEngine';
import { isSafeHttpsUrl } from '../../services/urlValidation';
import { getTodayStr, isDateOverdue } from '../../utils/dates';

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
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const today = getTodayStr();

  // Indicador discreto em Finanças
  const hasPendingBills = useMemo(() => {
    const monthKey = getCurrentMonthKey();
    const income = getIncomeForMonth(data.finance.incomeConfig, monthKey);
    const items = getExpensesForMonth(data.finance.expenses, monthKey, data.finance.statuses);
    const sum = calculateMonthSummary(items, income);
    return sum.igorTotalCount - sum.igorPaidCount > 0;
  }, [data.finance]);

  // Indicador vermelho em Lembretes (vencidos)
  const hasOverdueReminders = useMemo(
    () => data.reminders.some((r) => !r.completed && Boolean(r.date && isDateOverdue(r.date, r.time))),
    [data.reminders]
  );

  // Indicador discreto em Agenda (hoje)
  const hasTodayAgenda = useMemo(() => {
    if (data.calendarEvents.some((ev) => ev.date === today)) return true;
    if (data.academicActivities.some((act) => act.status !== 'Cancelado' && act.date === today)) return true;
    if (data.reminders.some((rem) => !rem.completed && rem.date === today)) return true;
    return false;
  }, [data.calendarEvents, data.academicActivities, data.reminders, today]);

  const assistantUrl = isSafeHttpsUrl(data.userPreferences.assistantUrl)
    ? data.userPreferences.assistantUrl
    : DEFAULT_ASSISTANT_URL;

  const visibleQuickLinks = useMemo(
    () => data.appLinks.filter((l) => l.visible).sort((a, b) => a.order - b.order),
    [data.appLinks]
  );

  return (
    <div className="minimal-home">
      {/* BARRA HORIZONTAL MINIMALISTA — ABERTURA DIRETA + GAVETA DE ATALHOS */}
      <section aria-label="Painéis de fluxo" className="minimal-dock-section">
        <div className="minimal-flow-bar" role="navigation" aria-label="Módulos da Meridian">
          <button
            type="button"
            className="minimal-flow-chip"
            onClick={() => navigate('/financeiro')}
          >
            <span className="minimal-flow-circle">
              <Wallet size={17} strokeWidth={1.65} />
              {hasPendingBills && <span className="minimal-chip-dot bronze" aria-hidden="true" />}
            </span>
            <span className="minimal-flow-label">Finanças</span>
          </button>

          <button
            type="button"
            className="minimal-flow-chip"
            onClick={() => navigate('/faculdade')}
          >
            <span className="minimal-flow-circle">
              <GraduationCap size={17} strokeWidth={1.65} />
            </span>
            <span className="minimal-flow-label">Faculdade</span>
          </button>

          <button
            type="button"
            className="minimal-flow-chip"
            onClick={() => navigate('/lembretes')}
          >
            <span className="minimal-flow-circle">
              <CheckSquare size={17} strokeWidth={1.65} />
              {hasOverdueReminders && (
                <span className="minimal-chip-dot danger" aria-hidden="true" />
              )}
            </span>
            <span className="minimal-flow-label">Lembretes</span>
          </button>

          <button
            type="button"
            className="minimal-flow-chip"
            onClick={() => navigate('/agenda')}
          >
            <span className="minimal-flow-circle">
              <Calendar size={17} strokeWidth={1.65} />
              {hasTodayAgenda && <span className="minimal-chip-dot bronze" aria-hidden="true" />}
            </span>
            <span className="minimal-flow-label">Agenda</span>
          </button>

          <span className="minimal-flow-divider" aria-hidden="true" />

          {/* Bolinha do Comando Rápido ao lado */}
          <button
            type="button"
            aria-expanded={shortcutsOpen}
            aria-label="Comando Rápido"
            title="Comando Rápido"
            className={`minimal-flow-chip minimal-quick-orb ${shortcutsOpen ? 'active' : ''}`}
            onClick={() => setShortcutsOpen((prev) => !prev)}
          >
            <span className="minimal-flow-circle quick-orb-circle">
              <Zap size={16} strokeWidth={1.7} />
            </span>
            <span className="minimal-flow-label">Atalhos</span>
          </button>
        </div>

        {/* GAVETA DE COMANDO RÁPIDO COM TRANSIÇÃO SUAVE PARA BAIXO */}
        <div className={`minimal-drawer-shell ${shortcutsOpen ? 'open' : ''}`}>
          <div className="minimal-drawer-inner">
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
          </div>
        </div>
      </section>
    </div>
  );
}
