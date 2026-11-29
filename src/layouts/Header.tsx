import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Monitor, Moon, Settings, Sun } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { MeridianLogo } from '../components/MeridianLogo';
import { formatHeaderDatePtBr, formatLocalTime } from '../utils/dates';

const THEME_TITLES = {
  system: 'Tema: Automático (Sistema)',
  light: 'Tema: Claro',
  dark: 'Tema: Escuro',
};

export function Header() {
  const { data, themePref, cycleTheme, privacyMode, togglePrivacyMode, lockNow } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const pinActive = Boolean(data.userPreferences.pinConfig.enabled && data.userPreferences.pinConfig.hash);
  const dateLabel = formatHeaderDatePtBr(now);
  const timeLabel = formatLocalTime(now);
  const isSettings = location.pathname === '/configuracoes';

  const renderThemeIcon = () => {
    if (themePref === 'dark') return <Moon size={17} strokeWidth={1.65} />;
    if (themePref === 'light') return <Sun size={17} strokeWidth={1.65} />;
    return <Monitor size={17} strokeWidth={1.65} />;
  };

  return (
    <header className="meridian-header">
      <div className="meridian-header-inner">
        {/* Linha superior: Privacidade/PIN à esquerda | Logotipo oficial centralizado | Tema/Config à direita */}
        <div className="meridian-header-top">
          <div className="meridian-header-left">
            <button
              type="button"
              className={`icon-btn ${privacyMode ? 'active' : ''}`}
              onClick={togglePrivacyMode}
              title={privacyMode ? 'Desativar Modo Discrição' : 'Ativar Modo Discrição'}
              aria-label={privacyMode ? 'Desativar Modo Discrição' : 'Ativar Modo Discrição'}
              aria-pressed={privacyMode}
            >
              {privacyMode ? <EyeOff size={17} strokeWidth={1.65} /> : <Eye size={17} strokeWidth={1.65} />}
            </button>

            {pinActive && (
              <button
                type="button"
                className="icon-btn"
                onClick={lockNow}
                title="Bloquear Tela"
                aria-label="Bloquear Tela"
              >
                <Lock size={17} strokeWidth={1.65} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="meridian-header-center"
            onClick={() => navigate('/')}
            aria-label="Meridian — Ir para o início"
          >
            <MeridianLogo size={28} />
          </button>

          <div className="meridian-header-right">
            <button
              type="button"
              className="icon-btn"
              onClick={cycleTheme}
              title={THEME_TITLES[themePref]}
              aria-label={THEME_TITLES[themePref]}
            >
              {renderThemeIcon()}
            </button>

            <button
              type="button"
              className={`icon-btn ${isSettings ? 'active' : ''}`}
              onClick={() => navigate('/configuracoes')}
              title="Configurações"
              aria-label="Configurações"
            >
              <Settings size={17} strokeWidth={1.65} />
            </button>
          </div>
        </div>

        {/* Pílula compacta centralizada: Boas-vindas • Data • Hora local HH:mm */}
        <div className="meridian-greeting-row">
          <div className="meridian-greeting-pill">
            <strong>Bem-vindo, Senhor Igor</strong>
            <span aria-hidden="true">•</span>
            <span>{dateLabel}</span>
            <span aria-hidden="true">•</span>
            <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500, color: 'var(--text-primary)' }}>
              {timeLabel}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
