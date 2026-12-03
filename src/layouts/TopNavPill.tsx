import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Calendar,
  CheckSquare,
  GraduationCap,
  HardDrive,
  LayoutGrid,
  Link2,
  Mail,
  Plus,
  Scale,
  Sparkles,
  Wallet,
  Zap,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { DEFAULT_ASSISTANT_URL } from '../database/db';
import {
  calculateMonthSummary,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../modules/finance/financeEngine';
import { isSafeHttpsUrl } from '../services/urlValidation';
import { getTodayStr, isDateOverdue } from '../utils/dates';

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

export function TopNavPill() {
  const { data, triggerQuickCreate } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const actionWrapRef = useRef<HTMLDivElement | null>(null);

  const today = getTodayStr();

  useEffect(() => {
    setMenuOpen(false);
    setShortcutsOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (actionWrapRef.current && !actionWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const hasPendingBills = useMemo(() => {
    const monthKey = getCurrentMonthKey();
    const income = getIncomeForMonth(data.finance.incomeConfig, monthKey);
    const items = getExpensesForMonth(data.finance.expenses, monthKey, data.finance.statuses);
    const sum = calculateMonthSummary(items, income);
    return sum.igorTotalCount - sum.igorPaidCount > 0;
  }, [data.finance]);

  const hasOverdueReminders = useMemo(
    () => data.reminders.some((r) => !r.completed && Boolean(r.date && isDateOverdue(r.date, r.time))),
    [data.reminders]
  );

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

  const handleQuickCreate = (
    target: 'reminder' | 'event' | 'activity' | 'finance',
    route: string
  ) => {
    setMenuOpen(false);
    if (target === 'finance') {
      navigate(route);
      return;
    }
    triggerQuickCreate(target);
    navigate(route);
  };

  return (
    <div className="arch-nav-sticky">
      <div className="arch-nav-shell">
        {/* Faixa arquitetônica ampla: 5 módulos separados por divisórias verticais 1px */}
        <nav className="arch-nav-rail" aria-label="Navegação principal da Meridian">
          <NavLink
            to="/"
            end
            className={({ isActive }) => `arch-nav-item ${isActive ? 'active' : ''}`}
          >
            <LayoutGrid size={15} strokeWidth={1.65} />
            <span className="arch-nav-text">Início</span>
          </NavLink>

          <span className="arch-nav-sep" aria-hidden="true" />

          <NavLink
            to="/financeiro"
            className={({ isActive }) => `arch-nav-item ${isActive ? 'active' : ''}`}
          >
            <span className="arch-nav-icon">
              <Wallet size={15} strokeWidth={1.65} />
              {hasPendingBills && <span className="arch-dot bronze" aria-hidden="true" />}
            </span>
            <span className="arch-nav-text">Finanças</span>
          </NavLink>

          <span className="arch-nav-sep" aria-hidden="true" />

          <NavLink
            to="/faculdade"
            className={({ isActive }) => `arch-nav-item ${isActive ? 'active' : ''}`}
          >
            <GraduationCap size={15} strokeWidth={1.65} />
            <span className="arch-nav-text">Faculdade</span>
          </NavLink>

          <span className="arch-nav-sep" aria-hidden="true" />

          <NavLink
            to="/lembretes"
            className={({ isActive }) => `arch-nav-item ${isActive ? 'active' : ''}`}
          >
            <span className="arch-nav-icon">
              <CheckSquare size={15} strokeWidth={1.65} />
              {hasOverdueReminders && <span className="arch-dot vivid-red" aria-hidden="true" />}
            </span>
            <span className="arch-nav-text">Lembretes</span>
          </NavLink>

          <span className="arch-nav-sep" aria-hidden="true" />

          <NavLink
            to="/agenda"
            className={({ isActive }) => `arch-nav-item ${isActive ? 'active' : ''}`}
          >
            <span className="arch-nav-icon">
              <Calendar size={15} strokeWidth={1.65} />
              {hasTodayAgenda && <span className="arch-dot bronze" aria-hidden="true" />}
            </span>
            <span className="arch-nav-text">Agenda</span>
          </NavLink>
        </nav>

        {/* Controles laterais elegantes: Atalhos + Botão "+" integrado à direita */}
        <div className="arch-nav-right">
          <button
            type="button"
            aria-expanded={shortcutsOpen}
            className={`arch-shortcuts-btn ${shortcutsOpen ? 'active' : ''}`}
            onClick={() => setShortcutsOpen((prev) => !prev)}
            title="Acesso Rápido (Atalhos)"
          >
            <Zap size={14} strokeWidth={1.75} />
            <span className="arch-shortcuts-label">Atalhos</span>
          </button>

          <div className="top-nav-action-wrap" ref={actionWrapRef}>
            <button
              type="button"
              className={`arch-add-btn ${menuOpen ? 'open' : ''}`}
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-label="Criação rápida"
              title="Criação rápida"
            >
              <Plus size={17} strokeWidth={2.1} />
            </button>

            {menuOpen && (
              <div className="top-nav-popover" role="menu" aria-label="Criar novo item">
                <button
                  type="button"
                  className="top-nav-popover-item"
                  role="menuitem"
                  onClick={() => handleQuickCreate('reminder', '/lembretes')}
                >
                  <CheckSquare size={14} />
                  <span>Novo Lembrete</span>
                </button>
                <button
                  type="button"
                  className="top-nav-popover-item"
                  role="menuitem"
                  onClick={() => handleQuickCreate('event', '/agenda')}
                >
                  <Calendar size={14} />
                  <span>Novo Compromisso</span>
                </button>
                <button
                  type="button"
                  className="top-nav-popover-item"
                  role="menuitem"
                  onClick={() => handleQuickCreate('activity', '/faculdade')}
                >
                  <GraduationCap size={14} />
                  <span>Nova Atividade</span>
                </button>
                <button
                  type="button"
                  className="top-nav-popover-item"
                  role="menuitem"
                  onClick={() => handleQuickCreate('finance', '/financeiro')}
                >
                  <Wallet size={14} />
                  <span>Ir para Finanças</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Gaveta de Acesso Rápido (Atalhos) abaixo da faixa arquitetônica */}
      <div className={`arch-shortcuts-drawer ${shortcutsOpen ? 'open' : ''}`}>
        <div className="minimal-drawer-inner">
          <div className="minimal-drawer-card">
            <div className="minimal-drawer-head" style={{ marginBottom: 10 }}>
              <div className="minimal-drawer-eyebrow" style={{ margin: 0 }}>
                Acesso Rápido
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ minHeight: 26, padding: '0 6px', fontSize: '0.72rem' }}
                onClick={() => {
                  setShortcutsOpen(false);
                  navigate('/configuracoes');
                }}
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
                    onClick={() => {
                      setShortcutsOpen(false);
                      navigate('/configuracoes');
                    }}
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
    </div>
  );
}
