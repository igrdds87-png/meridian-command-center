import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Settings } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { MeridianLogo } from '../components/MeridianLogo';
import { formatHeaderDatePtBr, formatLocalTime } from '../utils/dates';

export function Header() {
  const { overdueSummary } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  const dateLabel = formatHeaderDatePtBr(now);
  const timeLabel = formatLocalTime(now);
  const isSettings = location.pathname === '/configuracoes';
  const hasOverdue = overdueSummary.total > 0;

  return (
    <header className="meridian-header">
      <div className="meridian-header-inner">
        <div className="meridian-header-top">
          {/* Esquerda vazia para simetria editorial */}
          <div className="meridian-header-left" />

          {/* Centro: Brasão Oficial + MERIDIAN */}
          <button
            type="button"
            className="meridian-header-center"
            onClick={() => navigate('/')}
            aria-label="Meridian — Ir para o início"
          >
            <MeridianLogo size={38} />
          </button>

          {/* Direita: apenas engrenagem nítida de Configurações */}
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
