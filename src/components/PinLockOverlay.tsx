import { useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { verifyPinWithSalt } from '../services/cryptoService';
import { MeridianLogo } from './MeridianLogo';

export function PinLockOverlay() {
  const { data, isLocked, unlockSession } = useApp();
  const [digits, setDigits] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const pinCfg = data.userPreferences.pinConfig;
  if (!isLocked || !pinCfg.enabled || !pinCfg.hash) return null;

  const handleVerify = async (candidate: string) => {
    if (candidate.length < 4) {
      setError('Digite seu PIN de 4 a 6 dígitos.');
      return;
    }
    setChecking(true);
    setError('');
    try {
      const ok = await verifyPinWithSalt(candidate, pinCfg.salt, pinCfg.hash);
      if (ok) {
        setDigits('');
        unlockSession();
      } else {
        setError('PIN incorreto. Tente novamente.');
        setDigits('');
      }
    } finally {
      setChecking(false);
    }
  };

  const appendDigit = (d: string) => {
    if (checking || digits.length >= 6) return;
    setError('');
    setDigits((prev) => prev + d);
  };

  const removeLast = () => {
    setError('');
    setDigits((prev) => prev.slice(0, -1));
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        backgroundColor: 'var(--bg-canvas)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Desbloqueio da Meridian"
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 360,
          padding: 30,
          borderRadius: 'var(--radius-lg)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 18,
        }}
      >
        <MeridianLogo size={36} stacked />

        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          <Lock size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
          Digite seu PIN local para continuar
        </div>

        {/* Indicador de dígitos */}
        <div style={{ display: 'flex', gap: 10, minHeight: 16, alignItems: 'center' }}>
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <span
              key={idx}
              style={{
                width: 11,
                height: 11,
                borderRadius: '50%',
                backgroundColor: idx < digits.length ? 'var(--text-primary)' : 'transparent',
                border: `1.5px solid ${idx < digits.length ? 'var(--text-primary)' : 'var(--border-strong)'}`,
                opacity: idx >= 4 && digits.length <= idx ? 0.35 : 1,
              }}
            />
          ))}
        </div>

        {error && (
          <div className="form-error" style={{ width: '100%', textAlign: 'center' }}>
            {error}
          </div>
        )}

        {/* Teclado numérico */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 10,
            width: '100%',
            maxWidth: 256,
          }}
        >
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
            <button
              key={n}
              type="button"
              className="btn btn-secondary"
              style={{ height: 52, fontSize: '1.1rem' }}
              onClick={() => appendDigit(n)}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 52 }}
            onClick={() => setDigits('')}
          >
            Limpar
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 52, fontSize: '1.1rem' }}
            onClick={() => appendDigit('0')}
          >
            0
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ height: 52 }}
            onClick={removeLast}
            aria-label="Apagar último dígito"
          >
            <Delete size={18} />
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', maxWidth: 256 }}
          disabled={digits.length < 4 || checking}
          onClick={() => void handleVerify(digits)}
        >
          {checking ? 'Verificando...' : 'Desbloquear'}
        </button>
      </div>
    </div>
  );
}
