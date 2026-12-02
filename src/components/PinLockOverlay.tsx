import { useEffect, useState } from 'react';
import { Delete, Fingerprint, Lock } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { verifyDeviceBiometric } from '../services/biometricService';
import { verifyPinWithSalt } from '../services/cryptoService';
import { primeIntroVideoForAudio } from './MeridianIntroSplash';
import { MeridianLogo } from './MeridianLogo';

export function PinLockOverlay() {
  const { data, isLocked, unlockSession } = useApp();
  const [digits, setDigits] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const pinCfg = data.userPreferences.pinConfig;
  const biometricReady = Boolean(pinCfg.biometricEnabled && pinCfg.biometricCredentialId);
  const hasLock = Boolean(pinCfg.enabled && (pinCfg.hash || biometricReady));

  useEffect(() => {
    if (!isLocked) {
      setDigits('');
      setError('');
    }
  }, [isLocked]);

  const handleBiometricUnlock = async () => {
    if (!pinCfg.biometricCredentialId || checking) return;
    primeIntroVideoForAudio();
    setChecking(true);
    setError('');
    try {
      const ok = await verifyDeviceBiometric(pinCfg.biometricCredentialId);
      if (ok) {
        unlockSession();
      } else {
        setError('Biometria não confirmada. Tente novamente ou use seu PIN.');
      }
    } finally {
      setChecking(false);
    }
  };

  const handleVerifyPin = async (candidate: string) => {
    if (!pinCfg.hash) return;
    if (candidate.length < 4) {
      setError('Digite seu PIN de 4 a 6 dígitos.');
      return;
    }
    primeIntroVideoForAudio();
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
    const next = digits + d;
    setDigits(next);
    if (next.length === 4 && pinCfg.hash) {
      void handleVerifyPin(next);
    }
  };

  const removeLast = () => {
    setError('');
    setDigits((prev) => prev.slice(0, -1));
  };

  useEffect(() => {
    if (!isLocked || !hasLock) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        removeLast();
      } else if (e.key === 'Enter' && digits.length >= 4) {
        e.preventDefault();
        void handleVerifyPin(digits);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!isLocked || !hasLock) return null;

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
          maxWidth: 368,
          padding: 30,
          borderRadius: 'var(--radius-bento)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 18,
          ['--emblem-cutout' as string]: 'var(--bg-surface)',
        }}
      >
        <MeridianLogo size={54} stacked />

        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          <Lock size={13} style={{ verticalAlign: '-2px', marginRight: 5, color: 'var(--accent-bronze)' }} />
          {biometricReady ? 'Desbloqueie com Biometria ou PIN' : 'Digite seu PIN local para continuar'}
        </div>

        {biometricReady && (
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', maxWidth: 260 }}
            disabled={checking}
            onClick={() => void handleBiometricUnlock()}
          >
            <Fingerprint size={18} />
            <span>{checking ? 'Verificando...' : 'Desbloquear com Biometria'}</span>
          </button>
        )}

        {error && (
          <div className="form-error" style={{ width: '100%', textAlign: 'center' }}>
            {error}
          </div>
        )}

        {pinCfg.hash && (
          <>
            <div style={{ display: 'flex', gap: 10, minHeight: 16, alignItems: 'center' }}>
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <span
                  key={idx}
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: '50%',
                    backgroundColor: idx < digits.length ? 'var(--accent-bronze)' : 'transparent',
                    border: `1.5px solid ${
                      idx < digits.length ? 'var(--accent-bronze)' : 'var(--border-strong)'
                    }`,
                    opacity: idx >= 4 && digits.length <= idx ? 0.35 : 1,
                  }}
                />
              ))}
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 10,
                width: '100%',
                maxWidth: 260,
              }}
            >
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 50, fontSize: '1.08rem' }}
                  onClick={() => appendDigit(n)}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 50 }}
                onClick={() => setDigits('')}
              >
                Limpar
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 50, fontSize: '1.08rem' }}
                onClick={() => appendDigit('0')}
              >
                0
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 50 }}
                onClick={removeLast}
                aria-label="Apagar último dígito"
              >
                <Delete size={18} />
              </button>
            </div>

            <button
              type="button"
              className={`btn ${biometricReady ? 'btn-secondary' : 'btn-primary'}`}
              style={{ width: '100%', maxWidth: 260 }}
              disabled={digits.length < 4 || checking}
              onClick={() => void handleVerifyPin(digits)}
            >
              {checking ? 'Verificando...' : 'Desbloquear com PIN'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
