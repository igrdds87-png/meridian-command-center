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
 * Layout do player. O arquivo intro.mp4 já é Full HD 1920×1080 sem moldura.
 * - Computador / paisagem: preenche a tela inteira (cover).
 * - Celular em pé: vídeo grande ocupando a altura útil, mantendo a logo MERIDIAN inteira,
 *   com bordas suavizadas sobre um fundo desfocado do próprio vídeo (sem barras pretas).
 */
interface FrameLayout {
  mode: 'cover' | 'portrait';
  video: { left: number; top: number; width: number; height: number };
}

/** Fração mínima da largura do vídeo que precisa ficar visível no celular (a logo ocupa ~41% central). */
const PORTRAIT_MIN_VISIBLE = 0.46;

function computeFrameLayout(vw: number, vh: number): FrameLayout {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const coverScale = Math.max(W / vw, H / vh);
  const visibleFraction = W / (vw * coverScale);
  if (visibleFraction >= PORTRAIT_MIN_VISIBLE) {
    const width = vw * coverScale;
    const height = vh * coverScale;
    return {
      mode: 'cover',
      video: { left: (W - width) / 2, top: (H - height) / 2, width, height },
    };
  }
  const s = W / (vw * PORTRAIT_MIN_VISIBLE);
  const width = vw * s;
  const height = vh * s;
  return {
    mode: 'portrait',
    video: { left: (W - width) / 2, top: (H - height) / 2, width, height },
  };
}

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

  const videoSrc = `${import.meta.env.BASE_URL}intro.mp4?v=fhd1080`;

  const setVideoNode = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    sharedVideoEl = node;
  }, []);

  // ---- Enquadramento responsivo (Full HD em tela cheia no PC, vídeo grande + fundo desfocado no celular) ----
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [layout, setLayout] = useState<FrameLayout | null>(null);

  const recomputeLayout = useCallback(() => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth || !vid.videoHeight) return;
    setLayout(computeFrameLayout(vid.videoWidth, vid.videoHeight));
  }, []);

  const handleLoadedData = useCallback(() => {
    recomputeLayout();
    setVideoVisible(true);
  }, [recomputeLayout]);

  useEffect(() => {
    const onResize = () => recomputeLayout();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, [recomputeLayout]);

  // Fundo desfocado (somente no celular em pé) preenchendo acima/abaixo do vídeo, sem barras pretas
  useEffect(() => {
    if (!active || !layout || layout.mode !== 'portrait') return;
    const canvas = bgCanvasRef.current;
    const vid = videoRef.current;
    if (!canvas || !vid) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      if (vid.readyState >= 2 && vid.videoWidth) {
        const screenAspect = window.innerWidth / window.innerHeight;
        const sh = vid.videoHeight;
        const sw = Math.min(vid.videoWidth, sh * screenAspect);
        const sx = (vid.videoWidth - sw) / 2;
        try {
          ctx.drawImage(vid, sx, 0, sw, sh, 0, 0, canvas.width, canvas.height);
        } catch {
          // ignore
        }
      }
      raf = window.requestAnimationFrame(draw);
    };
    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, [active, layout]);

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
      <canvas
        ref={bgCanvasRef}
        className={`meridian-intro-bg ${layout?.mode === 'portrait' && videoVisible ? 'ready' : ''}`}
        width={36}
        height={72}
        aria-hidden="true"
      />
      <video
        ref={setVideoNode}
        className={`meridian-intro-video ${layout?.mode === 'portrait' ? 'portrait' : ''} ${
          videoVisible && layout ? 'ready' : ''
        }`}
        style={
          layout
            ? {
                left: layout.video.left,
                top: layout.video.top,
                width: layout.video.width,
                height: layout.video.height,
              }
            : undefined
        }
        src={videoSrc}
        playsInline
        preload="auto"
        disablePictureInPicture
        onLoadedData={handleLoadedData}
        onLoadedMetadata={recomputeLayout}
        onPlaying={() => {
          startedPlayingRef.current = true;
          setAwaiting(false);
          if (!layout) recomputeLayout();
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
