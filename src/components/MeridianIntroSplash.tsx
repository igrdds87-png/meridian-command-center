import { useCallback, useEffect, useRef, useState } from 'react';

interface MeridianIntroSplashProps {
  active: boolean;
  runId: number;
  onFinish: () => void;
}

const LOAD_TIMEOUT_MS = 8000;
const MAX_PLAYBACK_TIMEOUT_MS = 14000;
const FADE_DURATION_MS = 500;

let sharedVideoEl: HTMLVideoElement | null = null;

/**
 * Pré-autoriza o elemento <video> dentro do clique síncrono do usuário (antes de qualquer await),
 * garantindo que o navegador libere o áudio imediatamente quando o PIN/Biometria confirmar.
 */
export function primeIntroVideoForAudio(): void {
  const vid = sharedVideoEl;
  if (!vid) return;
  vid.muted = false;
  vid.volume = 1;
  if (vid.readyState < 1) {
    try {
      vid.load();
    } catch {
      // ignore
    }
  }
}

/**
 * Inicia o vídeo do zero com som 100% ativo dentro de um gesto do usuário.
 */
export function triggerIntroVideoPlay(): void {
  const vid = sharedVideoEl;
  if (!vid) return;
  try {
    vid.currentTime = 0;
  } catch {
    // ignore
  }
  vid.muted = false;
  vid.volume = 1;
  void vid.play().catch(() => {
    // Caso o navegador ainda recuse, o estado interno exibirá o toque único para iniciar com som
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
  const startedPlayingRef = useRef(false);

  const [fadingOut, setFadingOut] = useState(false);
  const [videoVisible, setVideoVisible] = useState(false);
  const [awaitingGesture, setAwaitingGesture] = useState(false);
  const awaitingGestureRef = useRef(false);

  const setAwaiting = useCallback((val: boolean) => {
    awaitingGestureRef.current = val;
    setAwaitingGesture(val);
  }, []);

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

  const handleTapToStartWithSound = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    setAwaiting(false);
    try {
      vid.currentTime = 0;
    } catch {
      // ignore
    }
    vid.muted = false;
    vid.volume = 1;
    void vid
      .play()
      .then(() => {
        startedPlayingRef.current = true;
        setVideoVisible(true);
      })
      .catch(() => {
        beginFadeAndExit();
      });
  }, [beginFadeAndExit, setAwaiting]);

  useEffect(() => {
    if (!active) {
      fadingRef.current = false;
      startedPlayingRef.current = false;
      setFadingOut(false);
      setAwaiting(false);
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
    startedPlayingRef.current = false;
    setFadingOut(false);
    setAwaiting(false);

    const vid = videoRef.current;
    if (vid) {
      if (vid.readyState >= 2) {
        setVideoVisible(true);
      }

      if (!vid.paused && !vid.muted) {
        startedPlayingRef.current = true;
        setVideoVisible(true);
      } else {
        try {
          vid.currentTime = 0;
        } catch {
          // ignore
        }
        vid.muted = false;
        vid.volume = 1;
        void vid
          .play()
          .then(() => {
            startedPlayingRef.current = true;
            setAwaiting(false);
            setVideoVisible(true);
          })
          .catch(() => {
            // Navegador bloqueou autoplay com som na abertura direta sem clique prévio:
            // pausa limpo no primeiro frame em tela cheia aguardando 1 toque para tocar com 100% de áudio
            setAwaiting(true);
            setVideoVisible(true);
          });
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        beginFadeAndExit();
      } else if (awaitingGestureRef.current && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        handleTapToStartWithSound();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    // Segurança: só encerra por timeout se não estiver aguardando o toque inicial do usuário
    const loadSafetyTimer = window.setTimeout(() => {
      if (!startedPlayingRef.current && !awaitingGestureRef.current && !fadingRef.current) {
        if (videoRef.current && videoRef.current.readyState < 2) {
          beginFadeAndExit();
        }
      }
    }, LOAD_TIMEOUT_MS);

    const maxPlaybackTimer = window.setTimeout(() => {
      if (startedPlayingRef.current && !fadingRef.current) {
        beginFadeAndExit();
      }
    }, MAX_PLAYBACK_TIMEOUT_MS);

    return () => {
      window.clearTimeout(loadSafetyTimer);
      window.clearTimeout(maxPlaybackTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [active, runId, beginFadeAndExit, setAwaiting, handleTapToStartWithSound]);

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
      onClick={awaitingGesture ? handleTapToStartWithSound : undefined}
    >
      <video
        ref={setVideoNode}
        className={`meridian-intro-video ${videoVisible ? 'ready' : ''}`}
        src={videoSrc}
        playsInline
        preload="auto"
        disablePictureInPicture
        onLoadedData={() => setVideoVisible(true)}
        onPlaying={() => {
          startedPlayingRef.current = true;
          setAwaiting(false);
          setVideoVisible(true);
        }}
        onEnded={beginFadeAndExit}
        onError={() => {
          if (active) beginFadeAndExit();
        }}
      />

      {active && awaitingGesture && (
        <div className="meridian-intro-entry-prompt">
          <span className="meridian-intro-entry-pill">Toque para entrar</span>
        </div>
      )}

      {active && (
        <button
          type="button"
          className="meridian-intro-skip-btn"
          onClick={(e) => {
            e.stopPropagation();
            beginFadeAndExit();
          }}
        >
          Pular
        </button>
      )}
    </div>
  );
}
