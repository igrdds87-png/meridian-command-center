import { useCallback, useEffect, useRef, useState } from 'react';
import { MeridianEmblem } from './MeridianLogo';
import { startIntroAudioSession, type IntroAudioSession } from '../services/introAudioEngine';

interface MeridianIntroSplashProps {
  onFinish: () => void;
  videoSrc?: string;
}

interface CloudPuff {
  x: number;
  y: number;
  rx: number;
  ry: number;
  speed: number;
  opacity: number;
}

const DEFAULT_VIDEO_SRC = './assets/meridian-intro.mp4';
const TOTAL_DURATION_MS = 5100;
const FADE_START_MS = 4580;

function clamp(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const c = clamp(t);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(t: number): number {
  const c = clamp(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function createGrainCanvas(size = 160): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (g) {
    const img = g.createImageData(size, size);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const v = Math.floor(Math.random() * 255);
      data[i] = v;
      data[i + 1] = Math.floor(v * 0.96);
      data[i + 2] = Math.floor(v * 0.9);
      data[i + 3] = 24;
    }
    g.putImageData(img, 0, 0);
  }
  return c;
}

function createCloudLayer(): CloudPuff[] {
  return [
    { x: 0.14, y: 0.28, rx: 0.34, ry: 0.11, speed: 0.015, opacity: 0.32 },
    { x: 0.48, y: 0.22, rx: 0.42, ry: 0.13, speed: -0.012, opacity: 0.36 },
    { x: 0.84, y: 0.32, rx: 0.36, ry: 0.12, speed: 0.018, opacity: 0.30 },
    { x: 0.30, y: 0.44, rx: 0.48, ry: 0.14, speed: -0.016, opacity: 0.28 },
    { x: 0.72, y: 0.46, rx: 0.44, ry: 0.12, speed: 0.014, opacity: 0.26 },
  ];
}

function drawCanopyBank(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  horizonY: number,
  side: 'left' | 'right',
  scrollZ: number,
  color: string,
  riverWidthFactor: number
) {
  ctx.fillStyle = color;
  ctx.beginPath();
  const edgeX = side === 'left' ? 0 : width;
  ctx.moveTo(edgeX, height + 20);
  ctx.lineTo(edgeX, horizonY - 4);

  const steps = 26;
  for (let i = 0; i <= steps; i += 1) {
    const p = i / steps; // 0 = horizonte, 1 = primeiro plano
    const y = horizonY + p * (height + 20 - horizonY);
    // Perspectiva: o rio alarga em direção à câmera e serpenteia suavemente
    const meander = Math.sin(p * 3.4 - scrollZ * 1.15) * width * 0.055 * (0.25 + p * 0.75);
    const halfRiver = width * riverWidthFactor * (0.045 + Math.pow(p, 1.55) * 0.36);
    const treeSilhouette =
      (Math.sin(p * 24 - scrollZ * 5.2 + (side === 'left' ? 0 : 2.1)) * 0.5 +
        Math.cos(p * 41 - scrollZ * 8.4) * 0.35) *
      (8 + p * 26);

    const bankX =
      side === 'left'
        ? width * 0.5 + meander - halfRiver + treeSilhouette
        : width * 0.5 + meander + halfRiver - treeSilhouette;

    ctx.lineTo(bankX, y);
  }

  ctx.lineTo(edgeX, height + 20);
  ctx.closePath();
  ctx.fill();
}

export function MeridianIntroSplash({
  onFinish,
  videoSrc = DEFAULT_VIDEO_SRC,
}: MeridianIntroSplashProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const brandRef = useRef<HTMLDivElement | null>(null);
  const audioSessionRef = useRef<IntroAudioSession | null>(null);
  const startTimeRef = useRef<number>(0);
  const finishedRef = useRef(false);

  const [useVideo, setUseVideo] = useState(true);
  const [videoReady, setVideoReady] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);

  const finishCleanly = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setFadingOut(true);
    audioSessionRef.current?.stop();
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // ignore
      }
    }
    window.setTimeout(() => {
      onFinish();
    }, 380);
  }, [onFinish]);

  // Se o vídeo MP4 externo carregar, toca com áudio nativo e encerra ao final
  useEffect(() => {
    if (!useVideo || !videoReady) return;
    const vid = videoRef.current;
    if (!vid) return;

    vid.muted = false;
    void vid.play().catch(() => {
      // Fallback caso o navegador exija gesto para som do MP4
      vid.muted = true;
      void vid.play().catch(() => {
        setUseVideo(false);
      });
    });
  }, [useVideo, videoReady]);

  // Motor visual fallback (Cena Aérea Amazônia 5.0s) + Assinatura Sonora Web Audio API
  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      const id = window.setTimeout(finishCleanly, 1200);
      return () => window.clearTimeout(id);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishCleanly();
    };
    window.addEventListener('keydown', onKeyDown);

    // Áudio ativo por padrão; se o vídeo MP4 existir e tocar com som próprio, silencia a síntese
    startTimeRef.current = performance.now();
    const session = startIntroAudioSession(0);
    audioSessionRef.current = session;

    // Desbloqueia silenciosamente no primeiro gesto caso o navegador tenha suspenso o AudioContext
    const unlockOnGesture = () => {
      const elapsedSec = Math.max(0, (performance.now() - startTimeRef.current) / 1000);
      session.unlockAndSync(elapsedSec);
    };
    window.addEventListener('pointerdown', unlockOnGesture, { once: true, passive: true });
    window.addEventListener('keydown', unlockOnGesture, { once: true });

    const canvas = canvasRef.current;
    if (!canvas) {
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('pointerdown', unlockOnGesture);
        window.removeEventListener('keydown', unlockOnGesture);
        session.stop();
      };
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('pointerdown', unlockOnGesture);
        window.removeEventListener('keydown', unlockOnGesture);
        session.stop();
      };
    }

    const clouds = createCloudLayer();
    const grainCanvas = createGrainCanvas(160);
    let lastGrainTick = 0;
    let grainX = 0;
    let grainY = 0;

    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;

    const renderFrame = (now: number) => {
      const elapsedMs = now - startTimeRef.current;
      const t = elapsedMs / 1000;

      // Se o vídeo MP4 carregou com sucesso, deixa o <video> governar o visual
      if (useVideo && videoReady) {
        if (elapsedMs >= TOTAL_DURATION_MS + 400) {
          finishCleanly();
          return;
        }
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }

      const cx = width * 0.5;
      const isCompact = width < 640;

      // Fase 1 (0.0s – 1.8s): voo rasante sobre o Rio Amazonas
      // Fase 2 (1.8s – 3.5s): subida rápida de drone + tilt para cima atravessando nuvens
      // Fase 3 (3.5s – 5.0s): céu aberto estabilizado + emblema + MERIDIAN + flare anamórfico
      const climbT = easeInOutCubic(clamp((t - 1.72) / 1.72));
      const horizonY = height * (0.43 + climbT * 0.58); // desce do meio até a base abrindo o céu limpo
      const sunY = height * (0.37 + climbT * 0.25); // sol poente estabiliza no terço médio-baixo do céu aberto

      /* ==================== 1. CÉU EM DEGRADÊ (AZUL-ARDÓSIA PROFUNDO → DOURADO QUEIMADO) ==================== */
      ctx.globalCompositeOperation = 'source-over';
      const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
      skyGrad.addColorStop(0, '#132030'); // Azul-ardósia profundo no topo
      skyGrad.addColorStop(0.28 + climbT * 0.08, '#23364B');
      skyGrad.addColorStop(0.56 + climbT * 0.10, '#6E5847');
      skyGrad.addColorStop(0.78 + climbT * 0.08, '#C27E35'); // Dourado queimado
      skyGrad.addColorStop(1, '#E6B25E'); // Âmbar quente no horizonte
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, width, height);

      // Halo solar quente do pôr do sol (golden hour)
      ctx.globalCompositeOperation = 'lighter';
      const sunGlowRadius = Math.max(width, height) * (0.42 + 0.1 * climbT);
      const sunGlow = ctx.createRadialGradient(cx, sunY, 6, cx, sunY, sunGlowRadius);
      sunGlow.addColorStop(0, 'rgba(255, 240, 198, 0.72)');
      sunGlow.addColorStop(0.22, 'rgba(244, 186, 94, 0.38)');
      sunGlow.addColorStop(0.52, 'rgba(196, 118, 42, 0.14)');
      sunGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sunGlow;
      ctx.fillRect(0, 0, width, height);

      /* ==================== 2. RIO AMAZONAS ESPELHADO + FLORESTA DENSA (0.0s – 3.1s) ==================== */
      if (horizonY < height + 40) {
        ctx.globalCompositeOperation = 'source-over';

        // Base espelhada da água do rio refletindo o entardecer
        const waterGrad = ctx.createLinearGradient(0, horizonY, 0, height);
        waterGrad.addColorStop(0, '#D99442');
        waterGrad.addColorStop(0.32, '#8F5A2B');
        waterGrad.addColorStop(0.72, '#2B2B28');
        waterGrad.addColorStop(1, '#121817');
        ctx.fillStyle = waterGrad;
        ctx.fillRect(0, horizonY, width, height - horizonY);

        // Reflexo líquido de ouro fundido correndo sob a câmera em voo rasante
        ctx.globalCompositeOperation = 'lighter';
        const rippleRows = 38;
        for (let i = 0; i < rippleRows; i += 1) {
          const p = i / rippleRows;
          const ry = horizonY + Math.pow(p, 1.45) * (height - horizonY);
          const wave = Math.sin(p * 18 - t * 9.5) * (6 + p * 22);
          const halfW = width * (0.05 + p * 0.14) * (0.75 + 0.25 * Math.cos(i * 1.9 - t * 6));
          const alpha = (1 - p * 0.55) * 0.42 * (1 - smoothstep(2.3, 3.1, t));
          if (alpha <= 0.01) continue;

          const rGrad = ctx.createLinearGradient(cx + wave - halfW, ry, cx + wave + halfW, ry);
          rGrad.addColorStop(0, 'rgba(245, 185, 86, 0)');
          rGrad.addColorStop(0.5, `rgba(255, 228, 162, ${alpha})`);
          rGrad.addColorStop(1, 'rgba(245, 185, 86, 0)');
          ctx.fillStyle = rGrad;
          ctx.fillRect(cx + wave - halfW, ry, halfW * 2, 1.4 + p * 2.8);
        }

        // Margens densas da Floresta Amazônica (2 planos de profundidade para realismo aéreo)
        ctx.globalCompositeOperation = 'source-over';
        const flightZ = t * 1.65;
        // Plano distante da mata (verde-musgo profundo sombreado)
        drawCanopyBank(ctx, width, height, horizonY - 6, 'left', flightZ * 0.65, '#13281F', 0.92);
        drawCanopyBank(ctx, width, height, horizonY - 6, 'right', flightZ * 0.65, '#13281F', 0.92);
        // Plano próximo da copa (verde-floresta quase obsidiana contra o pôr do sol)
        drawCanopyBank(ctx, width, height, horizonY + 4, 'left', flightZ, '#091711', 0.78);
        drawCanopyBank(ctx, width, height, horizonY + 4, 'right', flightZ, '#091711', 0.78);

        // Neblina baixa dourada flutuando sobre o rio e as copas (0.0s – 2.8s)
        const mistAlpha = 0.34 * (1 - smoothstep(2.0, 3.0, t));
        if (mistAlpha > 0.01) {
          const mistGrad = ctx.createLinearGradient(0, horizonY - 28, 0, horizonY + 95);
          mistGrad.addColorStop(0, 'rgba(246, 202, 134, 0)');
          mistGrad.addColorStop(0.45, `rgba(246, 204, 142, ${mistAlpha})`);
          mistGrad.addColorStop(1, 'rgba(246, 202, 134, 0)');
          ctx.fillStyle = mistGrad;
          ctx.fillRect(0, horizonY - 28, width, 125);
        }
      }

      /* ==================== 3. TRAVESSIA PELAS NUVENS DO ENTARDECER (1.85s – 3.45s) ==================== */
      const cloudPass = smoothstep(1.85, 2.45, t) * (1 - smoothstep(2.85, 3.55, t));
      if (cloudPass > 0.008) {
        ctx.globalCompositeOperation = 'screen';
        const cloudTravel = clamp((t - 1.8) / 1.75);
        for (const puff of clouds) {
          const px = ((puff.x + puff.speed * t + 1) % 1) * width;
          // Nuvens descem rapidamente conforme o drone atravessa a camada rumo ao céu limpo
          const py = (puff.y - 0.35 + cloudTravel * 1.15) * height;
          const rx = puff.rx * width;
          const ry = puff.ry * height;

          ctx.save();
          ctx.translate(px, py);
          ctx.scale(1, ry / Math.max(1, rx));
          const cGrad = ctx.createRadialGradient(0, 0, rx * 0.06, 0, 0, rx);
          cGrad.addColorStop(0, `rgba(255, 224, 174, ${puff.opacity * cloudPass})`);
          cGrad.addColorStop(0.55, `rgba(224, 166, 108, ${puff.opacity * 0.55 * cloudPass})`);
          cGrad.addColorStop(1, 'rgba(224, 166, 108, 0)');
          ctx.fillStyle = cGrad;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      /* ==================== 4. FLARE ANAMÓRFICO HORIZONTAL NATURAL (3.48s – 4.95s) ==================== */
      if (t >= 3.45) {
        const dt = t - 3.45;
        // Pulso suave em 3.5s (madeira) + brilho cristalino em 3.8s (bronze)
        const pulse1 = smoothstep(0, 0.12, dt) * Math.exp(-Math.max(0, dt - 0.1) * 2.2);
        const dt2 = Math.max(0, t - 3.78);
        const pulse2 =
          t >= 3.78 ? smoothstep(0, 0.08, dt2) * Math.exp(-Math.max(0, dt2 - 0.06) * 2.4) : 0;
        const flareStrength = clamp(pulse1 * 0.65 + pulse2 * 0.95);

        if (flareStrength > 0.01) {
          ctx.globalCompositeOperation = 'lighter';
          const flareY = height * (isCompact ? 0.44 : 0.43);
          const halfSpan = width * (0.28 + 0.38 * easeOutCubic(clamp(dt / 0.55)));

          // Risco horizontal anamórfico dourado quente
          const fGrad = ctx.createLinearGradient(cx - halfSpan, flareY, cx + halfSpan, flareY);
          fGrad.addColorStop(0, 'rgba(235, 182, 92, 0)');
          fGrad.addColorStop(0.24, `rgba(236, 184, 96, ${0.42 * flareStrength})`);
          fGrad.addColorStop(0.5, `rgba(255, 248, 224, ${0.95 * flareStrength})`);
          fGrad.addColorStop(0.76, `rgba(236, 184, 96, ${0.42 * flareStrength})`);
          fGrad.addColorStop(1, 'rgba(235, 182, 92, 0)');

          ctx.strokeStyle = fGrad;
          ctx.lineWidth = 2.1;
          ctx.beginPath();
          ctx.moveTo(cx - halfSpan, flareY);
          ctx.lineTo(cx + halfSpan, flareY);
          ctx.stroke();

          // Halation horizontal sutil Panavision
          const fHalo = ctx.createLinearGradient(cx - halfSpan * 0.8, flareY, cx + halfSpan * 0.8, flareY);
          fHalo.addColorStop(0, 'rgba(218, 158, 68, 0)');
          fHalo.addColorStop(0.5, `rgba(255, 226, 166, ${0.28 * flareStrength})`);
          fHalo.addColorStop(1, 'rgba(218, 158, 68, 0)');
          ctx.strokeStyle = fHalo;
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(cx - halfSpan * 0.8, flareY);
          ctx.lineTo(cx + halfSpan * 0.8, flareY);
          ctx.stroke();
        }
      }

      /* ==================== 5. GRÃO 70mm KODAK VISION3 500T (24fps) ==================== */
      if (now - lastGrainTick > 41.6) {
        lastGrainTick = now;
        grainX = Math.floor(Math.random() * 160);
        grainY = Math.floor(Math.random() * 160);
      }
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.08;
      const pattern = ctx.createPattern(grainCanvas, 'repeat');
      if (pattern) {
        ctx.save();
        ctx.translate(-grainX, -grainY);
        ctx.fillStyle = pattern;
        ctx.fillRect(grainX, grainY, width, height);
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      /* ==================== 6. LOCK-IN DO EMBLEMA + MERIDIAN NO CÉU ABERTO (3.45s – 5.0s) ==================== */
      if (brandRef.current) {
        const reveal = smoothstep(3.38, 3.92, t);
        const settleY = (1 - easeOutCubic(reveal)) * 14;
        const scale = 0.96 + 0.04 * easeOutCubic(reveal);
        brandRef.current.style.opacity = String(reveal);
        brandRef.current.style.transform = `translateY(${settleY.toFixed(2)}px) scale(${scale.toFixed(4)})`;
      }

      if (elapsedMs >= FADE_START_MS && !finishedRef.current) {
        setFadingOut(true);
      }
      if (elapsedMs >= TOTAL_DURATION_MS) {
        finishCleanly();
        return;
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
      session.stop();
    };
  }, [finishCleanly, useVideo, videoReady]);

  return (
    <div className={`meridian-intro-overlay ${fadingOut ? 'fading' : ''}`} role="presentation">
      {/* Vídeo MP4 em tela cheia caso /assets/meridian-intro.mp4 esteja disponível */}
      {useVideo && (
        <video
          ref={videoRef}
          className={`meridian-intro-video ${videoReady ? 'ready' : ''}`}
          src={videoSrc}
          playsInline
          autoPlay
          preload="auto"
          onCanPlay={() => {
            setVideoReady(true);
            // Se o MP4 possui faixa própria de áudio, encerra a síntese para evitar duplicação
            if (videoRef.current && !videoRef.current.muted) {
              audioSessionRef.current?.stop();
            }
          }}
          onEnded={finishCleanly}
          onError={() => {
            setUseVideo(false);
            setVideoReady(false);
          }}
        />
      )}

      {/* Fallback visual cinematográfico (Amazônia Golden Hour → Subida Drone → Céu Aberto) */}
      {(!useVideo || !videoReady) && (
        <>
          <canvas ref={canvasRef} className="meridian-intro-canvas" />

          <div className="meridian-intro-stage">
            <div ref={brandRef} className="meridian-intro-sky-brand" style={{ opacity: 0 }}>
              <div className="meridian-intro-compass">
                <MeridianEmblem size={58} color="#17191E" />
              </div>
              <div className="meridian-intro-serif" aria-label="MERIDIAN">
                MERIDIAN
              </div>
              <div className="meridian-intro-gold-hairline" aria-hidden="true" />
            </div>
          </div>
        </>
      )}

      {/* Único controle permitido: botão minimalista translúcido PULAR no canto inferior direito */}
      <button
        type="button"
        className="meridian-intro-skip-btn"
        onClick={finishCleanly}
      >
        Pular
      </button>
    </div>
  );
}
