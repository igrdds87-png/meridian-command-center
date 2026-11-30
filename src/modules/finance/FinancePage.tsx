import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { BackButton } from '../../components/BackButton';
import { FINANCIAL_APP_URL } from '../../database/db';

/**
 * Módulo Meridian Finanças rodando diretamente dentro da Central de Comando.
 * Como ambos compartilham o mesmo domínio seguro (igrdds87-png.github.io),
 * todo o cofre local, lançamentos mensais, PIN e sincronização (grana-sync.json)
 * operam nativamente aqui dentro sem alterar nem duplicar o projeto financeiro.
 */
export function FinancePage() {
  const navigate = useNavigate();
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <div className="finance-module-page">
      <div className="finance-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <BackButton label="Voltar" onClick={() => navigate('/')} />
          <span className="finance-topbar-title">Meridian Finanças</span>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={() => setReloadKey((k) => k + 1)}
          title="Recarregar Meridian Finanças"
          aria-label="Recarregar Meridian Finanças"
        >
          <RefreshCw size={16} strokeWidth={1.7} />
        </button>
      </div>

      <div className="finance-embed-shell">
        <iframe
          key={reloadKey}
          src={FINANCIAL_APP_URL}
          title="Meridian Finanças"
          className="finance-embed-frame"
          allow="clipboard-write"
        />
      </div>
    </div>
  );
}
