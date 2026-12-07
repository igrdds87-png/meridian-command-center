import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Calendar, CheckSquare, GraduationCap, Plane, Wallet } from 'lucide-react';
import { useApp } from '../app/AppContext';
import {
  calculateMonthSummary,
  getCurrentMonthKey,
  getExpensesForMonth,
  getIncomeForMonth,
} from '../modules/finance/financeEngine';
import { getTodayStr, isDateOverdue } from '../utils/dates';

export function TopNavPill() {
  const { data } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const today = getTodayStr();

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

  // Clicar no módulo já aberto recolhe suavemente para o estado de repouso (/)
  const handleSelectModule = (path: string) => {
    if (location.pathname === path) {
      navigate('/');
    } else {
      navigate(path);
    }
  };

  return (
    <nav className="silent-module-bar" aria-label="Módulos principais da Meridian">
      <div className="silent-module-list">
        <button
          type="button"
          className={`silent-module-btn ${location.pathname === '/financeiro' ? 'active' : ''}`}
          aria-pressed={location.pathname === '/financeiro'}
          onClick={() => handleSelectModule('/financeiro')}
        >
          <span className="arch-nav-icon">
            <Wallet size={15} strokeWidth={1.65} />
            {hasPendingBills && <span className="arch-dot bronze" aria-hidden="true" />}
          </span>
          <span>Finanças</span>
        </button>

        <button
          type="button"
          className={`silent-module-btn ${location.pathname === '/faculdade' ? 'active' : ''}`}
          aria-pressed={location.pathname === '/faculdade'}
          onClick={() => handleSelectModule('/faculdade')}
        >
          <GraduationCap size={15} strokeWidth={1.65} />
          <span>Faculdade</span>
        </button>

        <button
          type="button"
          className={`silent-module-btn ${location.pathname === '/lembretes' ? 'active' : ''}`}
          aria-pressed={location.pathname === '/lembretes'}
          onClick={() => handleSelectModule('/lembretes')}
        >
          <span className="arch-nav-icon">
            <CheckSquare size={15} strokeWidth={1.65} />
            {hasOverdueReminders && <span className="arch-dot vivid-red" aria-hidden="true" />}
          </span>
          <span>Lembretes</span>
        </button>

        <button
          type="button"
          className={`silent-module-btn ${location.pathname === '/agenda' ? 'active' : ''}`}
          aria-pressed={location.pathname === '/agenda'}
          onClick={() => handleSelectModule('/agenda')}
        >
          <span className="arch-nav-icon">
            <Calendar size={15} strokeWidth={1.65} />
            {hasTodayAgenda && <span className="arch-dot bronze" aria-hidden="true" />}
          </span>
          <span>Agenda</span>
        </button>

        <button
          type="button"
          className={`silent-module-btn ${location.pathname === '/viagem' ? 'active' : ''}`}
          aria-pressed={location.pathname === '/viagem'}
          onClick={() => handleSelectModule('/viagem')}
        >
          <Plane size={15} strokeWidth={1.65} />
          <span>Viagem</span>
        </button>
      </div>
    </nav>
  );
}
