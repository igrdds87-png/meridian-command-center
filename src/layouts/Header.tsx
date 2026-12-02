import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Lock, Settings } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { MeridianLogo } from '../components/MeridianLogo';
import { formatHeaderDatePtBr, formatLocalTime } from '../utils/dates';

export function Header() {
  const { data, lockNow, overdueSummary } = useApp();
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
  const hasImmediatePending = overdueSummary.total > 0;

  return (
    <header className="meridian-header">
      <div className="meridian-header-inner">
        <div className="meridian-header-top">
          {/* Esquerda: bloqueio rápido (se PIN/Biometria estiver ativo) */}
          <div className="meridian-header-left">
            {lockActive && (
              <button
                type="button"
                className="icon-btn header-bare-btn header-subtle-btn"
                onClick={lockNow}
                title="Bloquear Tela"
                aria-label="Bloquear Tela"
              >
                <Lock size={16} strokeWidth={1.75} />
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

          {/* Direita: engrenagem nítida e confortável (nuvem e tema dentro das Configurações) */}
          <div className="meridian-header-right">
            <button
              type="button"
              className={`icon-btn header-bare-btn header-subtle-gear ${isSettings ? 'active' : ''}`}
              onClick={() => navigate('/configuracoes')}
              title="Configurações"
              aria-label="Configurações"
            >
              <Settings size={17} strokeWidth={1.8} />
              {isSettings && <span className="header-bare-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Faixa Editorial: Saudação + Data/Hora + Indicador Minimalista de Pendências */}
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

          <button
            type="button"
            className={`header-pending-inline ${hasImmediatePending ? 'has-pending' : 'clear'}`}
            onClick={() =>
              navigate(
                overdueSummary.overdueReminders > 0
                  ? '/lembretes'
                  : overdueSummary.overdueAcademic > 0
                    ? '/faculdade'
                    : '/agenda'
              )
            }
          >
            <span
              className={`minimal-status-dot ${hasImmediatePending ? 'danger pulse-red' : 'ok'}`}
              aria-hidden="true"
            />
            <span>
              {hasImmediatePending ? 'Você tem pendências imediatas' : 'Sem pendências imediatas'}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
