import { useCallback, useEffect, useRef, useState } from 'react';

interface MeridianIntroSplashProps {
  active: boolean;
  runId: number;
  onFinish: () => void;
}

const SAFETY_TIMEOUT_MS = 6000;
const FADE_DURATION_MS = 500;

let sharedVideoEl: HTMLVideoElement | null = null;

/**
 * Dispara a reprodução do vídeo com áudio ativo diretamente dentro do gesto do usuário
 * (clique de confirmação do PIN, biometria ou "Rever abertura"), evitando bloqueio de autoplay.
 */
export function triggerIntroVideoPlay(): void {
  const vid = sharedVideoEl;
  if (!vid) return;
  try {
    vid.currentTime = 0;
  } catch {
    // ignore se ainda não carregou metadata
  }
  vid.muted = false;
  void vid.play().catch(() => {
    // Fallback silencioso caso o navegador ainda restrinja áudio sem gesto direto
    if (sharedVideoEl) {
      sharedVideoEl.muted = true;
      void sharedVideoEl.play().catch(() => {});
    }
  });
}

export function MeridianIntroSplash({
  active,
  runId,
  onFinish,
}: MeridianIntroSplashProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fadingRef = useRef(false);
  const fadeTimerRef = useRef<number | null>(null);
  const [fadingOut, setFadingOut] = useState(false);

  const videoSrc = `${import.meta.env.BASE_URL}intro.mp4`;

  const setVideoNode = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    sharedVideoEl = node;
  }, []);

  const beginFadeAndExit = useCallback(() => {
    if (fadingRef.current) return;
    fadingRef.current = true;
    setFadingOut(true);

    if (fadeTimerRef.current != null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    fadeTimerRef.current = window.setTimeout(() => {
      if (videoRef.current) {
        try {
          videoRef.current.pause();
        } catch {
          // ignore
        }
      }
      onFinish();
    }, FADE_DURATION_MS);
  }, [onFinish]);

  useEffect(() => {
    if (!active) {
      fadingRef.current = false;
      setFadingOut(false);
      if (fadeTimerRef.current != null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      if (videoRef.current) {
        try {
          videoRef.current.pause();
        } catch {
          // ignore
        }
      }
      return;
    }

    fadingRef.current = false;
    setFadingOut(false);

    const vid = videoRef.current;
    if (vid) {
      // Se já foi disparado sincronamente via triggerIntroVideoPlay() no clique, não reinicia à toa
      if (vid.paused) {
        try {
          vid.currentTime = 0;
        } catch {
          // ignore
        }
        vid.muted = false;
        void vid.play().catch(() => {
          if (videoRef.current) {
            videoRef.current.muted = true;
            void videoRef.current.play().catch(() => {});
          }
        });
      }
    }

    // Desmuta silenciosamente se o usuário tocar na tela durante autoplay inicial sem PIN
    const handleGestureUnmute = () => {
      if (videoRef.current && videoRef.current.muted) {
        videoRef.current.muted = false;
        void videoRef.current.play().catch(() => {});
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') beginFadeAndExit();
    };

    window.addEventListener('pointerdown', handleGestureUnmute, { once: true, passive: true });
    window.addEventListener('keydown', handleKeyDown);

    // Limite máximo de segurança de 6 segundos
    const safetyTimer = window.setTimeout(() => {
      beginFadeAndExit();
    }, SAFETY_TIMEOUT_MS);

    return () => {
      window.clearTimeout(safetyTimer);
      window.removeEventListener('pointerdown', handleGestureUnmute);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [active, runId, beginFadeAndExit]);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current != null) {
        window.clearTimeout(fadeTimerRef.current);
      }
      if (sharedVideoEl === videoRef.current) {
        sharedVideoEl = null;
      }
    };
  }, []);

  return (
    <div
      className={`meridian-intro-overlay ${active ? 'active' : 'inactive'} ${
        fadingOut ? 'fading' : ''
      }`}
      aria-hidden={!active}
      role="presentation"
    >
      <video
        ref={setVideoNode}
        className="meridian-intro-video"
        src={videoSrc}
        playsInline
        preload="auto"
        onEnded={beginFadeAndExit}
        onError={() => {
          if (active) beginFadeAndExit();
        }}
      />

      {active && (
        <button
          type="button"
          className="meridian-intro-skip-btn"
          onClick={beginFadeAndExit}
        >
          Pular
        </button>
      )}
    </div>
  );
}
