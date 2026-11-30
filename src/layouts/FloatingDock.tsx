import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { Calendar, CheckSquare, GraduationCap, LayoutGrid, Plus, Wallet } from 'lucide-react';
import { useApp } from '../app/AppContext';

const DOCK_TABS = [
  { to: '/', label: 'Início', icon: LayoutGrid, end: true },
  { to: '/financeiro', label: 'Finanças', icon: Wallet, end: false },
  { to: '/faculdade', label: 'Faculdade', icon: GraduationCap, end: false },
  { to: '/lembretes', label: 'Lembretes', icon: CheckSquare, end: false },
  { to: '/agenda', label: 'Agenda', icon: Calendar, end: false },
];

export function FloatingDock() {
  const { triggerQuickCreate } = useApp();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const actionWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (actionWrapRef.current && !actionWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const handleQuickAction = (target: 'reminder' | 'activity' | 'event' | 'expense', route: string) => {
    setMenuOpen(false);
    triggerQuickCreate(target);
    navigate(route);
  };

  return (
    <div className="floating-dock-wrapper">
      {/* Pílula Flutuante Principal */}
      <nav className="floating-dock-pill" aria-label="Navegação principal">
        {DOCK_TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) => `dock-item ${isActive ? 'active' : ''}`}
            >
              <Icon size={16} strokeWidth={1.75} />
              <span>{tab.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Esfera Circular Independente (+) para Criação Rápida */}
      <div className="dock-action-wrap" ref={actionWrapRef}>
        <div
          className={`dock-quick-menu ${menuOpen ? 'open' : 'closed'}`}
          aria-hidden={!menuOpen}
        >
          <button
            type="button"
            className="dock-quick-item"
            onClick={() => handleQuickAction('expense', '/financeiro')}
          >
            <Wallet size={15} color="var(--text-secondary)" />
            <span>Nova Despesa</span>
          </button>

          <button
            type="button"
            className="dock-quick-item"
            onClick={() => handleQuickAction('reminder', '/lembretes')}
          >
            <CheckSquare size={15} color="var(--text-secondary)" />
            <span>Novo Lembrete</span>
          </button>

          <button
            type="button"
            className="dock-quick-item"
            onClick={() => handleQuickAction('activity', '/faculdade')}
          >
            <GraduationCap size={15} color="var(--text-secondary)" />
            <span>Nova Atividade Acadêmica</span>
          </button>

          <button
            type="button"
            className="dock-quick-item"
            onClick={() => handleQuickAction('event', '/agenda')}
          >
            <Calendar size={15} color="var(--text-secondary)" />
            <span>Novo Compromisso</span>
          </button>
        </div>

        <button
          type="button"
          className="dock-sphere-btn"
          onClick={() => setMenuOpen((o) => !o)}
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Fechar criação rápida' : 'Criação rápida'}
          title="Criação rápida"
        >
          <Plus size={20} strokeWidth={2.2} className={`dock-sphere-icon ${menuOpen ? 'open' : ''}`} />
        </button>
      </div>
    </div>
  );
}
