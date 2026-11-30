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

/** Retângulo útil do vídeo (frações 0–1), descontando a moldura preta arredondada embutida no arquivo. */
interface CropRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface FrameLayout {
  mode: 'cover' | 'contain';
  clip: { left: number; top: number; width: number; height: number };
  video: { left: number; top: number; width: number; height: number };
}

const DEFAULT_CROP: CropRect = { x0: 0.03, y0: 0.08, x1: 0.97, y1: 0.92 };
const MAX_BORDER_FRACTION = 0.16;
/** Margem extra para esconder os cantos arredondados da moldura */
const CORNER_SAFETY = 0.014;

/**
 * Analisa o primeiro quadro e mede automaticamente as faixas pretas (moldura) embutidas no arquivo.
 */
function detectBakedFrame(vid: HTMLVideoElement): CropRect {
  try {
    const W = 320;
    const H = Math.max(1, Math.round((W * vid.videoHeight) / vid.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return DEFAULT_CROP;
    ctx.drawImage(vid, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;
    const lum = (x: number, y: number) => {
      const i = (y * W + x) * 4;
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    };
    const THRESH = 16;
    const rowAvg = (y: number) => {
      let s = 0;
      let n = 0;
      for (let x = Math.floor(W * 0.2); x < Math.ceil(W * 0.8); x += 2) {
        s += lum(x, y);
        n++;
      }
      return s / n;
    };
    const colAvg = (x: number) => {
      let s = 0;
      let n = 0;
      for (let y = Math.floor(H * 0.2); y < Math.ceil(H * 0.8); y += 2) {
        s += lum(x, y);
        n++;
      }
      return s / n;
    };
    const maxRows = Math.floor(H * MAX_BORDER_FRACTION);
    const maxCols = Math.floor(W * MAX_BORDER_FRACTION);
    let top = 0;
    while (top < maxRows && rowAvg(top) < THRESH) top++;
    let bottom = 0;
    while (bottom < maxRows && rowAvg(H - 1 - bottom) < THRESH) bottom++;
    let left = 0;
    while (left < maxCols && colAvg(left) < THRESH) left++;
    let right = 0;
    while (right < maxCols && colAvg(W - 1 - right) < THRESH) right++;

    const hasFrame = top + bottom + left + right > 0;
    if (!hasFrame) return { x0: 0, y0: 0, x1: 1, y1: 1 };
    const safeX = CORNER_SAFETY;
    const safeY = CORNER_SAFETY * (W / H);
    return {
      x0: Math.min(MAX_BORDER_FRACTION, left / W + safeX),
      y0: Math.min(MAX_BORDER_FRACTION, top / H + safeY),
      x1: Math.max(1 - MAX_BORDER_FRACTION, 1 - right / W - safeX),
      y1: Math.max(1 - MAX_BORDER_FRACTION, 1 - bottom / H - safeY),
    };
  } catch {
    return DEFAULT_CROP;
  }
}

/**
 * Desktop/paisagem: preenche a tela inteira (cover) sem moldura.
 * Celular em pé: mostra o quadro inteiro na largura (contain) sem cortar a logo, com fundo desfocado.
 */
function computeFrameLayout(vw: number, vh: number, crop: CropRect): FrameLayout {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const cw = (crop.x1 - crop.x0) * vw;
  const ch = (crop.y1 - crop.y0) * vh;
  const contentAspect = cw / ch;
  const viewportAspect = W / H;
  const mode: FrameLayout['mode'] = viewportAspect >= contentAspect * 0.72 ? 'cover' : 'contain';
  const s = mode === 'cover' ? Math.max(W / cw, H / ch) : Math.min(W / cw, H / ch);
  const clipW = cw * s;
  const clipH = ch * s;
  return {
    mode,
    clip: { left: (W - clipW) / 2, top: (H - clipH) / 2, width: clipW, height: clipH },
    video: { left: -crop.x0 * vw * s, top: -crop.y0 * vh * s, width: vw * s, height: vh * s },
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

  const videoSrc = `${import.meta.env.BASE_URL}intro.mp4`;

  const setVideoNode = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    sharedVideoEl = node;
  }, []);

  // ---- Remoção da moldura preta arredondada embutida no arquivo + enquadramento responsivo ----
  const cropRef = useRef<CropRect>(DEFAULT_CROP);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [layout, setLayout] = useState<FrameLayout | null>(null);

  const recomputeLayout = useCallback(() => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth || !vid.videoHeight) return;
    setLayout(computeFrameLayout(vid.videoWidth, vid.videoHeight, cropRef.current));
  }, []);

  const handleLoadedData = useCallback(() => {
    const vid = videoRef.current;
    if (vid) {
      cropRef.current = detectBakedFrame(vid);
    }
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

  // Fundo desfocado (somente no modo retrato/contain) para preencher a tela sem cortar o vídeo
  useEffect(() => {
    if (!active || !layout || layout.mode !== 'contain') return;
    const canvas = bgCanvasRef.current;
    const vid = videoRef.current;
    if (!canvas || !vid) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      if (vid.readyState >= 2 && vid.videoWidth) {
        const c = cropRef.current;
        const sx = c.x0 * vid.videoWidth;
        const sy = c.y0 * vid.videoHeight;
        const sw = (c.x1 - c.x0) * vid.videoWidth;
        const sh = (c.y1 - c.y0) * vid.videoHeight;
        try {
          ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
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
        className={`meridian-intro-bg ${layout?.mode === 'contain' && videoVisible ? 'ready' : ''}`}
        width={64}
        height={36}
        aria-hidden="true"
      />
      <div
        className="meridian-intro-clip"
        style={
          layout
            ? {
                left: layout.clip.left,
                top: layout.clip.top,
                width: layout.clip.width,
                height: layout.clip.height,
              }
            : undefined
        }
      >
      <video
        ref={setVideoNode}
        className={`meridian-intro-video ${videoVisible && layout ? 'ready' : ''}`}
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
      </div>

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
