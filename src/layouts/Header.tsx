import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Cloud,
  CloudAlert,
  Eye,
  EyeOff,
  Lock,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import { useApp } from '../app/AppContext';
import { MeridianLogo } from '../components/MeridianLogo';
import { formatHeaderDatePtBr, formatLocalTime } from '../utils/dates';

const THEME_TITLES = {
  system: 'Tema: Automático (Sistema)',
  light: 'Tema: Marfim Claro',
  dark: 'Tema: Obsidiana Escuro',
};

export function Header() {
  const {
    data,
    themePref,
    cycleTheme,
    privacyMode,
    togglePrivacyMode,
    lockNow,
    cloudMeta,
    cloudStatus,
    syncCloudNow,
  } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  const pinCfg = data.userPreferences.pinConfig;
  const lockActive = Boolean(
    pinCfg.enabled && (pinCfg.hash || (pinCfg.biometricEnabled && pinCfg.biometricCredentialId))
  );
  const dateLabel = formatHeaderDatePtBr(now);
  const timeLabel = formatLocalTime(now);
  const isSettings = location.pathname === '/configuracoes';

  const renderThemeIcon = () => {
    if (themePref === 'dark') return <Moon size={17} strokeWidth={1.6} />;
    if (themePref === 'light') return <Sun size={17} strokeWidth={1.6} />;
    return <Monitor size={17} strokeWidth={1.6} />;
  };

  return (
    <header className="meridian-header">
      <div className="meridian-header-inner">
        <div className="meridian-header-top">
          {/* Esquerda: Modo Discrição, Bloqueio e Status da Nuvem */}
          <div className="meridian-header-left">
            <button
              type="button"
              className={`icon-btn header-bare-btn ${privacyMode ? 'active' : ''}`}
              onClick={togglePrivacyMode}
              title={privacyMode ? 'Desativar Modo Discrição' : 'Ativar Modo Discrição'}
              aria-label={privacyMode ? 'Desativar Modo Discrição' : 'Ativar Modo Discrição'}
              aria-pressed={privacyMode}
            >
              {privacyMode ? <EyeOff size={17} strokeWidth={1.6} /> : <Eye size={17} strokeWidth={1.6} />}
              {privacyMode && <span className="header-bare-dot" aria-hidden="true" />}
            </button>

            {lockActive && (
              <button
                type="button"
                className="icon-btn header-bare-btn"
                onClick={lockNow}
                title="Bloquear Tela"
                aria-label="Bloquear Tela"
              >
                <Lock size={17} strokeWidth={1.6} />
              </button>
            )}

            {cloudMeta.connected && (
              <button
                type="button"
                className="cloud-status-pill"
                onClick={() => void syncCloudNow(false)}
                title="Sincronizar agora com Gist privado cifrado"
              >
                {cloudStatus === 'syncing' ? (
                  <RefreshCw size={12} className="spin-icon" />
                ) : cloudStatus === 'error' ? (
                  <CloudAlert size={12} color="var(--status-danger)" />
                ) : (
                  <Cloud size={12} color="var(--accent-bronze)" />
                )}
                <span className="cloud-status-text">
                  {cloudStatus === 'syncing'
                    ? 'Sincronizando'
                    : cloudStatus === 'error'
                      ? 'Falha'
                      : 'Sincronizado'}
                </span>
              </button>
            )}
          </div>

          {/* Centro: Brasão Oficial + MERIDIAN + IA • AMAPÁ • BRASIL */}
          <button
            type="button"
            className="meridian-header-center"
            onClick={() => navigate('/')}
            aria-label="Meridian — Ir para o início"
          >
            <MeridianLogo size={36} showSubtitle />
          </button>

          {/* Direita: Tema e Configurações */}
          <div className="meridian-header-right">
            <button
              type="button"
              className="icon-btn header-bare-btn"
              onClick={cycleTheme}
              title={THEME_TITLES[themePref]}
              aria-label={THEME_TITLES[themePref]}
            >
              {renderThemeIcon()}
            </button>

            <button
              type="button"
              className={`icon-btn header-bare-btn ${isSettings ? 'active' : ''}`}
              onClick={() => navigate('/configuracoes')}
              title="Configurações"
              aria-label="Configurações"
            >
              <Settings size={17} strokeWidth={1.6} />
              {isSettings && <span className="header-bare-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Faixa Editorial: Saudação + Data + Relógio Tabular com Pulso Bronze */}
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
        </div>
      </div>
    </header>
  );
}
