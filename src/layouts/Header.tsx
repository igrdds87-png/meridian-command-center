import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  AudioLines,
  Calendar,
  CheckSquare,
  GraduationCap,
  HardDrive,
  Link2,
  Mail,
  Plus,
  Scale,
  Settings,
  Sparkles,
  Wallet,
  Zap,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { MeridianLogo } from '../components/MeridianLogo';
import { DEFAULT_ASSISTANT_URL } from '../database/db';
import { isSafeHttpsUrl } from '../services/urlValidation';
import { formatHeaderDatePtBr, formatLocalTime } from '../utils/dates';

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

export function Header() {
  const { data, overdueSummary, triggerQuickCreate } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [now, setNow] = useState(() => new Date());
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const shortcutsRef = useRef<HTMLDivElement | null>(null);
  const createRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setShortcutsOpen(false);
    setCreateOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!shortcutsOpen && !createOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (shortcutsOpen && shortcutsRef.current && !shortcutsRef.current.contains(target)) {
        setShortcutsOpen(false);
      }
      if (createOpen && createRef.current && !createRef.current.contains(target)) {
        setCreateOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        setCreateOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [shortcutsOpen, createOpen]);

  const dateLabel = formatHeaderDatePtBr(now);
  const timeLabel = formatLocalTime(now);
  const isSettings = location.pathname === '/configuracoes';
  const isFinancePage = location.pathname === '/financeiro';
  const hasOverdue = overdueSummary.total > 0;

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
    setCreateOpen(false);
    if (target === 'finance') {
      navigate(route);
      return;
    }
    triggerQuickCreate(target);
    navigate(route);
  };

  return (
    <header className="meridian-header">
      <div className="meridian-header-inner">
        <div className="meridian-header-top">
          {/* Esquerda: Utilitário Atalhos (Comando Rápido) */}
          <div className="meridian-header-left" ref={shortcutsRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className={`header-util-btn ${shortcutsOpen ? 'active' : ''}`}
              onClick={() => {
                setCreateOpen(false);
                setShortcutsOpen((prev) => !prev);
              }}
              aria-expanded={shortcutsOpen}
              aria-label="Atalhos (Comando Rápido)"
              title="Atalhos"
            >
              <Zap size={14} strokeWidth={1.75} />
              <span className="header-util-label">Atalhos</span>
            </button>

            {shortcutsOpen && (
              <div className="meridian-solid-popover left-aligned" role="menu" aria-label="Atalhos rápidos">
                <div className="popover-section-head">
                  <span>Comando Rápido</span>
                  <button
                    type="button"
                    className="popover-edit-link"
                    onClick={() => {
                      setShortcutsOpen(false);
                      navigate('/configuracoes');
                    }}
                  >
                    Personalizar
                  </button>
                </div>

                <a
                  href={assistantUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="top-nav-popover-item"
                  onClick={() => setShortcutsOpen(false)}
                >
                  <Sparkles size={14} color="var(--accent-bronze)" />
                  <span style={{ flex: 1 }}>Assistente</span>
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
                        className="top-nav-popover-item"
                        onClick={() => setShortcutsOpen(false)}
                      >
                        {renderQuickIcon(link.label)}
                        <span style={{ flex: 1 }}>{label}</span>
                        <ArrowUpRight size={12} color="var(--text-muted)" />
                      </a>
                    );
                  }
                  return (
                    <button
                      key={link.id}
                      type="button"
                      className="top-nav-popover-item"
                      onClick={() => {
                        setShortcutsOpen(false);
                        navigate('/configuracoes');
                      }}
                    >
                      {renderQuickIcon(link.label)}
                      <span style={{ flex: 1 }}>{label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Centro: Brasão Oficial + MERIDIAN (recolhe para o estado de repouso) */}
          <button
            type="button"
            className="meridian-header-center"
            onClick={() => navigate('/')}
            aria-label="Meridian — Recolher para tela inicial"
            title="Recolher para início"
          >
            <MeridianLogo size={38} />
          </button>

          {/* Direita: Voz/Inteligência Meridian + Botão "+" + Engrenagem de Configurações */}
          <div className="meridian-header-right" style={{ gap: 10 }}>
            <button
              type="button"
              className="header-voice-btn"
              onClick={() => window.dispatchEvent(new Event('meridian:toggle-assistant'))}
              title="Inteligência Meridian (Alt + M)"
              aria-label="Abrir Inteligência Meridian"
            >
              <AudioLines size={16} strokeWidth={1.85} />
            </button>

            <div ref={createRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className={`header-plus-btn ${createOpen ? 'open' : ''}`}
                onClick={() => {
                  setShortcutsOpen(false);
                  setCreateOpen((prev) => !prev);
                }}
                aria-expanded={createOpen}
                aria-label="Criação rápida"
                title="Criação rápida"
              >
                <Plus size={16} strokeWidth={2.1} />
              </button>

              {createOpen && (
                <div className="meridian-solid-popover" role="menu" aria-label="Criar novo item">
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
                  {!isFinancePage && (
                    <button
                      type="button"
                      className="top-nav-popover-item"
                      role="menuitem"
                      onClick={() => handleQuickCreate('finance', '/financeiro')}
                    >
                      <Wallet size={14} />
                      <span>Ir para Finanças</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className={`icon-btn header-bare-btn header-subtle-gear ${isSettings ? 'active' : ''}`}
              onClick={() => navigate(isSettings ? '/' : '/configuracoes')}
              title="Configurações"
              aria-label="Configurações"
            >
              <Settings size={17} strokeWidth={1.8} />
              {isSettings && <span className="header-bare-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Faixa Editorial: Saudação + Data/Hora + Indicador de Pendências Atrasadas */}
        <div className="cockpit-meta-strip">
          <div className="cockpit-greeting">Bem-vindo, Senhor Igor</div>
          <div className="cockpit-clock-line">
            <span>{dateLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="cockpit-time">
              <span className="cockpit-pulse-dot" aria-hidden="true" />
              <span>{timeLabel}</span>
            </span>
          </div>

          {hasOverdue && (
            <button
              type="button"
              className="header-pending-inline has-pending"
              onClick={() =>
                navigate(overdueSummary.overdueReminders > 0 ? '/lembretes' : '/faculdade')
              }
            >
              <span className="vivid-red-dot" aria-hidden="true" />
              <span>Você tem pendências atrasadas</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
