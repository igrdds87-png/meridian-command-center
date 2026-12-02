import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Lock, Settings } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { MeridianLogo } from '../components/MeridianLogo';
import { formatHeaderDatePtBr, formatLocalTime } from '../utils/dates';

export function Header() {
  const { data, lockNow } = useApp();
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

  return (
    <header className="meridian-header">
      <div className="meridian-header-inner">
        <div className="meridian-header-top">
          {/* Esquerda: apenas bloqueio (se PIN estiver ativo) */}
          <div className="meridian-header-left">
            {lockActive && (
              <button
                type="button"
                className="icon-btn header-bare-btn header-subtle-btn"
                onClick={lockNow}
                title="Bloquear Tela"
                aria-label="Bloquear Tela"
              >
                <Lock size={14} strokeWidth={1.6} />
              </button>
            )}
          </div>

          {/* Centro: Brasão Oficial + MERIDIAN */}
          <button
            type="button"
            className="meridian-header-center"
            onClick={() => navigate('/')}
            aria-label="Meridian — Ir para o início"
          >
            <MeridianLogo size={38} />
          </button>

          {/* Direita: apenas engrenagem discreta (nuvem e tema ficam dentro das Configurações) */}
          <div className="meridian-header-right">
            <button
              type="button"
              className={`icon-btn header-bare-btn header-subtle-gear ${isSettings ? 'active' : ''}`}
              onClick={() => navigate('/configuracoes')}
              title="Configurações"
              aria-label="Configurações"
            >
              <Settings size={14} strokeWidth={1.6} />
              {isSettings && <span className="header-bare-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Faixa Editorial: Saudação + Data + Relógio Tabular */}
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
