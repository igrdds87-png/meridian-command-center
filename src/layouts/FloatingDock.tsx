import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Calendar, CheckSquare, GraduationCap, LayoutGrid, Plus, Wallet } from 'lucide-react';
import { useApp } from '../app/AppContext';

const DOCK_TABS = [
  { to: '/', label: 'Início', icon: LayoutGrid, end: true },
  { to: '/financeiro', label: 'Finanças', icon: Wallet, end: false },
  { to: '/faculdade', label: 'Faculdade', icon: GraduationCap, end: false },
  { to: '/lembretes', label: 'Lembretes', icon: CheckSquare, end: false },
  { to: '/agenda', label: 'Agenda', icon: Calendar, end: false },
];

const AUTO_HIDE_MS = 2500;
const DESKTOP_BOTTOM_ZONE_PX = 90;

function isTouchPrimary(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window && window.innerWidth <= 900;
}

export function FloatingDock() {
  const { triggerQuickCreate } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [visible, setVisible] = useState(true);

  const actionWrapRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const hoveringDockRef = useRef(false);
  const inBottomZoneRef = useRef(false);
  const menuOpenRef = useRef(false);

  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current != null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    if (menuOpenRef.current || hoveringDockRef.current || inBottomZoneRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      if (!menuOpenRef.current && !hoveringDockRef.current && !inBottomZoneRef.current) {
        setVisible(false);
      }
    }, AUTO_HIDE_MS);
  }, [clearHideTimer]);

  const revealTemporarily = useCallback(() => {
    setVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  // Exibe brevemente ao trocar de rota e agenda ocultação após 2,5s
  useEffect(() => {
    revealTemporarily();
  }, [location.pathname, revealTemporarily]);

  // Mantém visível enquanto o menu "+" estiver aberto
  useEffect(() => {
    if (menuOpen) {
      clearHideTimer();
      setVisible(true);
    } else {
      scheduleHide();
    }
  }, [menuOpen, clearHideTimer, scheduleHide]);

  // Comportamento separado Desktop (zona inferior 90px / fim da página) vs. Mobile (toque / rolagem)
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isTouchPrimary()) return;
      const distFromBottom = window.innerHeight - e.clientY;
      if (distFromBottom <= DESKTOP_BOTTOM_ZONE_PX) {
        inBottomZoneRef.current = true;
        clearHideTimer();
        setVisible(true);
      } else if (inBottomZoneRef.current) {
        inBottomZoneRef.current = false;
        scheduleHide();
      }
    };

    const handleMouseLeaveWindow = () => {
      if (isTouchPrimary()) return;
      inBottomZoneRef.current = false;
      hoveringDockRef.current = false;
      scheduleHide();
    };

    const handleScroll = () => {
      if (isTouchPrimary()) {
        revealTemporarily();
        return;
      }
      // Desktop: reaparece ao rolar até o fim da página
      const reachedBottom =
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 40;
      if (reachedBottom) {
        revealTemporarily();
      }
    };

    const handleTouchStart = () => {
      if (!isTouchPrimary()) return;
      revealTemporarily();
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    document.addEventListener('mouseleave', handleMouseLeaveWindow);
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });

    // Inicia o primeiro timer de 2,5s na montagem
    scheduleHide();

    return () => {
      clearHideTimer();
      window.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseleave', handleMouseLeaveWindow);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('touchstart', handleTouchStart);
    };
  }, [clearHideTimer, scheduleHide, revealTemporarily]);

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
    <div
      className={`floating-dock-wrapper ${visible ? 'dock-visible' : 'dock-hidden'}`}
      aria-hidden={!visible}
      onMouseEnter={() => {
        if (!isTouchPrimary()) {
          hoveringDockRef.current = true;
          clearHideTimer();
          setVisible(true);
        }
      }}
      onMouseLeave={() => {
        if (!isTouchPrimary()) {
          hoveringDockRef.current = false;
          scheduleHide();
        }
      }}
    >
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
