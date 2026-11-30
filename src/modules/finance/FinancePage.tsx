import { useNavigate } from 'react-router-dom';
import { ExternalLink, Lock, ShieldCheck, Wallet } from 'lucide-react';
import { BackButton } from '../../components/BackButton';
import { FINANCIAL_APP_URL } from '../../database/db';

/**
 * Módulo Meridian Financeiro integrado na estrutura da Central de Comando.
 * Preserva 100% o isolamento criptográfico, PIN e sincronização independente
 * da aplicação financeira em produção (`grana-site`), oferecendo acesso direto e seguro.
 */
export function FinancePage() {
  const navigate = useNavigate();

  return (
    <div>
      <div className="back-nav-row">
        <BackButton label="Voltar" onClick={() => navigate('/')} />
      </div>

      <div className="module-header">
        <div>
          <h1 className="module-title">Meridian Financeiro</h1>
          <p className="module-subtitle">
            Ecossistema financeiro independente integrado à Central de Comando
          </p>
        </div>

        <div className="module-actions">
          <a
            href={FINANCIAL_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary"
          >
            <Wallet size={16} />
            <span>Abrir Meridian Financeiro</span>
            <ExternalLink size={15} />
          </a>
        </div>
      </div>

      <div className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="flow-icon">
            <Wallet size={20} strokeWidth={1.7} />
          </span>
          <div>
            <strong style={{ fontSize: '1rem', display: 'block' }}>
              Cofre Financeiro em Produção (Isolamento Preservado)
            </strong>
            <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              {FINANCIAL_APP_URL}
            </span>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Por segurança e integridade do seu histórico mensal, o módulo financeiro opera em sua própria
          instância isolada com criptografia ponta-a-ponta, PIN próprio e Gist privado exclusivo
          (<code>grana-sync.json</code>), sem compartilhar chaves ou dados em texto plano com a Central.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 12,
          }}
        >
          <div
            style={{
              padding: 14,
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              fontSize: '0.82rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, marginBottom: 4 }}>
              <ShieldCheck size={15} color="var(--accent-bronze)" />
              <span>Zero Acoplamento</span>
            </div>
            <span style={{ color: 'var(--text-secondary)' }}>
              A central não lê nem altera seus lançamentos ou parcelas financeiras.
            </span>
          </div>

          <div
            style={{
              padding: 14,
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              fontSize: '0.82rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, marginBottom: 4 }}>
              <Lock size={15} color="var(--accent-bronze)" />
              <span>Gists Separados</span>
            </div>
            <span style={{ color: 'var(--text-secondary)' }}>
              A nuvem desta central utiliza arquivo dedicado, sem conflito com o financeiro.
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-start', paddingTop: 4 }}>
          <a
            href={FINANCIAL_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary"
          >
            <span>Acessar em nova aba segura</span>
            <ExternalLink size={14} />
          </a>
        </div>
      </div>
    </div>
  );
}
