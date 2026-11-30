import { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { MeridianEmblem } from './MeridianLogo';
import { startIntroAudioSession, type IntroAudioSession } from '../services/introAudioEngine';

interface MeridianIntroSplashProps {
  onFinish: () => void;
}

interface DustMote {
  x: number; // 0..1
  y: number; // 0..1
  z: number; // 0.25..1.4 (profundidade de campo)
  vx: number;
  vy: number;
  radius: number;
  phase: number;
}

const TOTAL_DURATION_MS = 5200;
const FADE_START_MS = 4650;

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

function easeInOutQuart(t: number): number {
  const c = clamp(t);
  return c < 0.5 ? 8 * c * c * c * c : 1 - Math.pow(-2 * c + 2, 4) / 2;
}

function createDustMotes(count = 78): DustMote[] {
  const motes: DustMote[] = [];
  for (let i = 0; i < count; i += 1) {
    // Concentra parte das partículas perto do horizonte central para a cena macro (0.0s - 1.5s)
    const nearHorizon = i < count * 0.55;
    motes.push({
      x: Math.random(),
      y: nearHorizon ? 0.38 + (Math.random() - 0.5) * 0.28 : Math.random(),
      z: 0.28 + Math.random() * 1.15,
      vx: (Math.random() - 0.5) * 0.008,
      vy: (Math.random() - 0.5) * 0.005 - 0.002,
      radius: 0.7 + Math.random() * 2.1,
      phase: Math.random() * Math.PI * 2,
    });
  }
  return motes;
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
      data[i + 1] = Math.min(255, Math.floor(v * 0.96));
      data[i + 2] = Math.floor(v * 0.9);
      data[i + 3] = 28;
    }
    g.putImageData(img, 0, 0);
  }
  return c;
}

export function MeridianIntroSplash({ onFinish }: MeridianIntroSplashProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const titleWrapRef = useRef<HTMLDivElement | null>(null);
  const emblemRef = useRef<HTMLDivElement | null>(null);
  const rimSweepRef = useRef<HTMLDivElement | null>(null);
  const audioSessionRef = useRef<IntroAudioSession | null>(null);
  const startTimeRef = useRef<number>(0);
  const finishedRef = useRef(false);

  const [fadingOut, setFadingOut] = useState(false);
  const [audioRunning, setAudioRunning] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const finishCleanly = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setFadingOut(true);
    audioSessionRef.current?.stop();
    window.setTimeout(() => {
      onFinish();
    }, 360);
  }, [onFinish]);

  const handleEnableSound = useCallback(async () => {
    const session = audioSessionRef.current;
    if (!session) return;
    const elapsedSec = Math.max(0, (performance.now() - startTimeRef.current) / 1000);
    const ok = await session.resumeAt(elapsedSec);
    if (ok) {
      setAudioRunning(true);
      setAudioBlocked(false);
    }
  }, []);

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

    // Inicia áudio sincronizado em 3 camadas
    startTimeRef.current = performance.now();
    const session = startIntroAudioSession(0);
    audioSessionRef.current = session;

    const checkAudioTimer = window.setTimeout(() => {
      if (session.state === 'running') {
        setAudioRunning(true);
        setAudioBlocked(false);
      } else if (session.state === 'suspended') {
        setAudioRunning(false);
        setAudioBlocked(true);
      }
    }, 180);

    const canvas = canvasRef.current;
    if (!canvas) {
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.clearTimeout(checkAudioTimer);
        session.stop();
      };
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.clearTimeout(checkAudioTimer);
        session.stop();
      };
    }

    const motes = createDustMotes(78);
    const grainCanvas = createGrainCanvas(160);
    let lastGrainTick = 0;
    let grainOffsetX = 0;
    let grainOffsetY = 0;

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
      const t = elapsedMs / 1000; // segundos (0.0 -> 5.2)

      // 1. Preto OLED absoluto (#000000)
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.5;
      const isCompact = width < 640;

      // Movimento de grua pesado (1.5s -> 3.6s): recua o horizonte e posiciona a cena monumental
      const craneT = easeInOutQuart(clamp((t - 1.4) / 2.15));
      const horizonBaseY = cy + (isCompact ? 22 : 34) * (1 - craneT) + (isCompact ? 42 : 56) * craneT;
      const horizonCurveDepth = (isCompact ? 28 : 46) * (1 - 0.62 * craneT);

      // 2. Neblina atmosférica fria (azul-aço profundo) + calor âmbar central (1.3s -> 5.0s)
      const hazeAlpha = smoothstep(1.2, 2.7, t) * (1 - 0.32 * smoothstep(4.2, 5.0, t));
      if (hazeAlpha > 0.005) {
        ctx.globalCompositeOperation = 'lighter';

        // Contraste frio azul-aço profundo nas laterais
        const coldGrad = ctx.createRadialGradient(
          cx,
          cy - height * 0.04,
          width * 0.06,
          cx,
          cy,
          Math.max(width, height) * 0.72
        );
        coldGrad.addColorStop(0, `rgba(42, 68, 98, ${0.15 * hazeAlpha})`);
        coldGrad.addColorStop(0.55, `rgba(22, 39, 58, ${0.11 * hazeAlpha})`);
        coldGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = coldGrad;
        ctx.fillRect(0, 0, width, height);

        // Calor âmbar/ouro sutil por trás dos monólitos
        const warmGrad = ctx.createRadialGradient(
          cx,
          cy + 8,
          10,
          cx,
          cy,
          Math.min(width, height) * 0.58
        );
        warmGrad.addColorStop(0, `rgba(198, 152, 76, ${0.19 * hazeAlpha})`);
        warmGrad.addColorStop(0.45, `rgba(145, 98, 38, ${0.08 * hazeAlpha})`);
        warmGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = warmGrad;
        ctx.fillRect(0, 0, width, height);
      }

      // 3. ATO 2 (1.5s – 3.9s): Holofotes Volumétricos Celestiais (Tributo à Fox / Villeneuve)
      const beamAlpha = smoothstep(1.45, 2.15, t) * (1 - smoothstep(3.85, 4.45, t) * 0.78);
      if (beamAlpha > 0.005) {
        ctx.globalCompositeOperation = 'lighter';
        const beams = [
          {
            originX: cx - width * 0.34,
            originY: height + 40,
            angle: -Math.PI * 0.34 + Math.sin(t * 0.85) * 0.16,
            spread: 0.17,
            color: 'rgba(218, 168, 86, ',
            strength: 0.15,
          },
          {
            originX: cx + width * 0.34,
            originY: height + 40,
            angle: -Math.PI * 0.66 - Math.sin(t * 0.78 + 0.8) * 0.15,
            spread: 0.16,
            color: 'rgba(130, 168, 212, ',
            strength: 0.11,
          },
          {
            originX: cx - width * 0.08,
            originY: height + 60,
            angle: -Math.PI * 0.48 + Math.cos(t * 0.92) * 0.12,
            spread: 0.13,
            color: 'rgba(240, 200, 128, ',
            strength: 0.12,
          },
        ];

        const beamLen = Math.hypot(width, height) * 1.15;
        for (const b of beams) {
          const x1 = b.originX + Math.cos(b.angle - b.spread) * beamLen;
          const y1 = b.originY + Math.sin(b.angle - b.spread) * beamLen;
          const x2 = b.originX + Math.cos(b.angle + b.spread) * beamLen;
          const y2 = b.originY + Math.sin(b.angle + b.spread) * beamLen;

          const grad = ctx.createLinearGradient(
            b.originX,
            b.originY,
            b.originX + Math.cos(b.angle) * beamLen * 0.78,
            b.originY + Math.sin(b.angle) * beamLen * 0.78
          );
          grad.addColorStop(0, `${b.color}${b.strength * beamAlpha})`);
          grad.addColorStop(0.55, `${b.color}${b.strength * 0.38 * beamAlpha})`);
          grad.addColorStop(1, `${b.color}0)`);

          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(b.originX, b.originY);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.closePath();
          ctx.fill();
        }
      }

      // 4. ATO 1 (0.0s – 1.5s): A Ignição do Horizonte (Curva Gravitacional / Equador de Tungstênio)
      const igniteProgress = easeOutCubic(clamp(t / 1.45));
      const horizonFade = 1 - 0.55 * smoothstep(3.8, 4.7, t);
      const halfSpan = width * (0.04 + 0.44 * igniteProgress);

      if (igniteProgress > 0.005) {
        ctx.globalCompositeOperation = 'lighter';
        const leftX = cx - halfSpan;
        const rightX = cx + halfSpan;
        const ctrlY = horizonBaseY - horizonCurveDepth;

        // Halation âmbar difuso da lente 70mm
        const haloGrad = ctx.createLinearGradient(leftX, horizonBaseY, rightX, horizonBaseY);
        haloGrad.addColorStop(0, 'rgba(186, 134, 52, 0)');
        haloGrad.addColorStop(0.28, `rgba(212, 156, 68, ${0.32 * horizonFade})`);
        haloGrad.addColorStop(0.5, `rgba(255, 224, 166, ${0.52 * horizonFade})`);
        haloGrad.addColorStop(0.72, `rgba(212, 156, 68, ${0.32 * horizonFade})`);
        haloGrad.addColorStop(1, 'rgba(186, 134, 52, 0)');

        ctx.strokeStyle = haloGrad;
        ctx.lineWidth = isCompact ? 7 : 10;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(leftX, horizonBaseY);
        ctx.quadraticCurveTo(cx, ctrlY, rightX, horizonBaseY);
        ctx.stroke();

        // Filamento fino incandescente (ouro fundido + núcleo branco estelar)
        const coreGrad = ctx.createLinearGradient(leftX, horizonBaseY, rightX, horizonBaseY);
        coreGrad.addColorStop(0, 'rgba(255, 210, 128, 0)');
        coreGrad.addColorStop(0.2, `rgba(232, 184, 98, ${0.82 * horizonFade})`);
        coreGrad.addColorStop(0.5, `rgba(255, 250, 236, ${0.98 * horizonFade})`);
        coreGrad.addColorStop(0.8, `rgba(232, 184, 98, ${0.82 * horizonFade})`);
        coreGrad.addColorStop(1, 'rgba(255, 210, 128, 0)');

        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(leftX, horizonBaseY);
        ctx.quadraticCurveTo(cx, ctrlY, rightX, horizonBaseY);
        ctx.stroke();

        // Ponto focal de ignição inicial (0.0s - 1.2s)
        const sparkStrength = smoothstep(0.02, 0.35, t) * (1 - smoothstep(0.95, 1.85, t));
        if (sparkStrength > 0.01) {
          const apexY = horizonBaseY - horizonCurveDepth * 0.5;
          const sparkGrad = ctx.createRadialGradient(cx, apexY, 1, cx, apexY, isCompact ? 54 : 84);
          sparkGrad.addColorStop(0, `rgba(255, 250, 235, ${0.88 * sparkStrength})`);
          sparkGrad.addColorStop(0.35, `rgba(220, 168, 82, ${0.4 * sparkStrength})`);
          sparkGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = sparkGrad;
          ctx.beginPath();
          ctx.arc(cx, apexY, isCompact ? 54 : 84, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Poeira cósmica microscópica iluminada (profundidade de campo rasa)
      const dustVis = smoothstep(0.15, 0.75, t) * (1 - smoothstep(4.3, 5.0, t));
      if (dustVis > 0.01) {
        ctx.globalCompositeOperation = 'lighter';
        const apexY = horizonBaseY - horizonCurveDepth * 0.5;
        for (const m of motes) {
          const driftX = (m.x + m.vx * t * m.z + 1) % 1;
          const driftY = (m.y + m.vy * t * m.z - craneT * 0.06 * m.z + 1) % 1;
          const px = driftX * width;
          const py = driftY * height;

          // Ilumina mais perto do horizonte ou durante os holofotes
          const distY = Math.abs(py - apexY) / (height * 0.45);
          const nearGlow = Math.max(0.18, 1 - distY);
          const twinkle = 0.65 + 0.35 * Math.sin(t * 2.4 + m.phase);
          const alpha = dustVis * nearGlow * twinkle * (0.22 + 0.35 * clamp(m.z));

          const r = m.radius * (m.z > 1.05 ? 1.55 : 0.9);
          ctx.fillStyle =
            m.z > 1.05
              ? `rgba(246, 212, 152, ${alpha * 0.55})`
              : `rgba(255, 240, 214, ${alpha * 0.8})`;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 6. ATO 3 (3.5s – 5.0s): Meridiano Vertical Laser-Sharp + Flare Anamórfico Panavision (4.0s)
      const meridianProgress = easeOutCubic(clamp((t - 3.48) / 0.52));
      const meridianFade = 1 - smoothstep(4.35, 5.05, t) * 0.65;
      if (meridianProgress > 0.005) {
        ctx.globalCompositeOperation = 'lighter';
        const lineTop = height * 0.08;
        const lineTargetBottom = height * 0.92;
        const currentBottom = lineTop + (lineTargetBottom - lineTop) * meridianProgress;

        // Halo vertical dourado sutil
        const vHalo = ctx.createLinearGradient(cx, lineTop, cx, currentBottom);
        vHalo.addColorStop(0, 'rgba(218, 174, 98, 0)');
        vHalo.addColorStop(0.45, `rgba(228, 184, 108, ${0.28 * meridianFade})`);
        vHalo.addColorStop(0.55, `rgba(255, 246, 224, ${0.42 * meridianFade})`);
        vHalo.addColorStop(1, 'rgba(218, 174, 98, 0)');

        ctx.strokeStyle = vHalo;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(cx, lineTop);
        ctx.lineTo(cx, currentBottom);
        ctx.stroke();

        // Feixe laser-sharp de 1.2px
        const vCore = ctx.createLinearGradient(cx, lineTop, cx, currentBottom);
        vCore.addColorStop(0, 'rgba(255, 248, 232, 0)');
        vCore.addColorStop(0.5, `rgba(255, 252, 242, ${0.95 * meridianFade})`);
        vCore.addColorStop(1, 'rgba(255, 248, 232, 0)');

        ctx.strokeStyle = vCore;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(cx, lineTop);
        ctx.lineTo(cx, currentBottom);
        ctx.stroke();
      }

      // Flare Anamórfico Horizontal Clássico no Lock-in (t = 4.00s)
      if (t >= 3.92) {
        const dt = t - 3.92;
        const flareRise = smoothstep(0, 0.09, dt);
        const flareDecay = Math.exp(-Math.max(0, dt - 0.08) * 3.1);
        const flareIntensity = flareRise * flareDecay;

        if (flareIntensity > 0.008) {
          ctx.globalCompositeOperation = 'lighter';
          const flareY = cy;
          const flareHalfW = width * (0.42 + 0.56 * easeOutCubic(clamp(dt / 0.24)));

          // Aberração cromática anamórfica azul-aço sutil acima/abaixo do eixo
          const chromaGrad = ctx.createLinearGradient(cx - flareHalfW, flareY, cx + flareHalfW, flareY);
          chromaGrad.addColorStop(0, 'rgba(78, 132, 210, 0)');
          chromaGrad.addColorStop(0.32, `rgba(96, 152, 228, ${0.24 * flareIntensity})`);
          chromaGrad.addColorStop(0.5, `rgba(255, 236, 198, ${0.35 * flareIntensity})`);
          chromaGrad.addColorStop(0.68, `rgba(96, 152, 228, ${0.24 * flareIntensity})`);
          chromaGrad.addColorStop(1, 'rgba(78, 132, 210, 0)');

          ctx.strokeStyle = chromaGrad;
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(cx - flareHalfW, flareY + 1.5);
          ctx.lineTo(cx + flareHalfW, flareY + 1.5);
          ctx.stroke();

          // Risco dourado anamórfico quente Panavision
          const goldFlare = ctx.createLinearGradient(cx - flareHalfW, flareY, cx + flareHalfW, flareY);
          goldFlare.addColorStop(0, 'rgba(218, 166, 78, 0)');
          goldFlare.addColorStop(0.18, `rgba(222, 172, 86, ${0.46 * flareIntensity})`);
          goldFlare.addColorStop(0.45, `rgba(255, 232, 180, ${0.92 * flareIntensity})`);
          goldFlare.addColorStop(0.5, `rgba(255, 255, 248, ${1.0 * flareIntensity})`);
          goldFlare.addColorStop(0.55, `rgba(255, 232, 180, ${0.92 * flareIntensity})`);
          goldFlare.addColorStop(0.82, `rgba(222, 172, 86, ${0.46 * flareIntensity})`);
          goldFlare.addColorStop(1, 'rgba(218, 166, 78, 0)');

          ctx.strokeStyle = goldFlare;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(cx - flareHalfW, flareY);
          ctx.lineTo(cx + flareHalfW, flareY);
          ctx.stroke();

          // Núcleo central de impacto cristalino
          const coreRad = isCompact ? 95 : 155;
          const burst = ctx.createRadialGradient(cx, flareY, 2, cx, flareY, coreRad);
          burst.addColorStop(0, `rgba(255, 252, 242, ${0.85 * flareIntensity})`);
          burst.addColorStop(0.32, `rgba(226, 178, 96, ${0.34 * flareIntensity})`);
          burst.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = burst;
          ctx.beginPath();
          ctx.arc(cx, flareY, coreRad, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 7. Grão orgânico Kodak Vision3 500T 70mm (atualizado em cadência autêntica de 24fps)
      if (now - lastGrainTick > 41.6) {
        lastGrainTick = now;
        grainOffsetX = Math.floor(Math.random() * 160);
        grainOffsetY = Math.floor(Math.random() * 160);
      }
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.06;
      const pattern = ctx.createPattern(grainCanvas, 'repeat');
      if (pattern) {
        ctx.save();
        ctx.translate(-grainOffsetX, -grainOffsetY);
        ctx.fillStyle = pattern;
        ctx.fillRect(grainOffsetX, grainOffsetY, width, height);
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      // 8. Atualiza a Tipografia Monumental MERIDIAN & Brasão sincronizados aos atos
      if (titleWrapRef.current) {
        const emerge = smoothstep(1.48, 3.35, t);
        const lockPulse = t >= 3.98 ? Math.exp(-(t - 3.98) * 6.5) * 0.018 : 0;
        const scale = 0.88 + 0.12 * easeOutCubic(emerge) + lockPulse;
        const translateY = (1 - easeOutCubic(emerge)) * 34;
        const tiltX = (1 - easeOutCubic(emerge)) * 18;
        const blurPx = (1 - smoothstep(1.75, 3.6, t)) * 5;

        titleWrapRef.current.style.opacity = String(emerge);
        titleWrapRef.current.style.transform = `perspective(900px) translateY(${translateY.toFixed(
          2
        )}px) rotateX(${tiltX.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        titleWrapRef.current.style.filter = blurPx > 0.15 ? `blur(${blurPx.toFixed(2)}px)` : 'none';
      }

      if (rimSweepRef.current) {
        const sweepPos = -40 + clamp((t - 1.5) / 2.6) * 180;
        rimSweepRef.current.style.backgroundPosition = `${sweepPos.toFixed(1)}% 50%`;
      }

      if (emblemRef.current) {
        const embVis = smoothstep(3.15, 4.05, t);
        const embY = (1 - easeOutCubic(embVis)) * 12;
        emblemRef.current.style.opacity = String(embVis);
        emblemRef.current.style.transform = `translateY(${embY.toFixed(2)}px)`;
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
      window.clearTimeout(checkAudioTimer);
      session.stop();
    };
  }, [finishCleanly]);

  return (
    <div
      className={`meridian-intro-overlay ${fadingOut ? 'fading' : ''}`}
      role="presentation"
      onClick={() => {
        if (audioBlocked) void handleEnableSound();
      }}
    >
      <canvas ref={canvasRef} className="meridian-intro-canvas" />

      {/* Monólitos Tipográficos MERIDIAN (Obsidiana + Tungstênio Escovado + Filetes Dourados) */}
      <div className="meridian-intro-stage">
        <div ref={emblemRef} className="meridian-intro-emblem" style={{ opacity: 0 }}>
          <MeridianEmblem size={46} color="#C9A66B" />
        </div>

        <div ref={titleWrapRef} className="meridian-intro-monolith" style={{ opacity: 0 }}>
          <div ref={rimSweepRef} className="meridian-intro-wordmark" aria-label="MERIDIAN">
            MERIDIAN
          </div>
          <div className="meridian-intro-inlay-line" aria-hidden="true" />
        </div>
      </div>

      {/* Controles Cinematográficos Discretos */}
      <div className="meridian-intro-controls">
        {audioBlocked ? (
          <button
            type="button"
            className="meridian-intro-btn"
            onClick={(e) => {
              e.stopPropagation();
              void handleEnableSound();
            }}
          >
            <Volume2 size={14} />
            <span>Ativar som</span>
          </button>
        ) : audioRunning ? (
          <span className="meridian-intro-audio-indicator" aria-hidden="true">
            <Volume2 size={13} />
            <span>Áudio IMAX</span>
          </span>
        ) : (
          <span className="meridian-intro-audio-indicator" aria-hidden="true">
            <VolumeX size={13} />
          </span>
        )}

        <button
          type="button"
          className="meridian-intro-btn"
          onClick={(e) => {
            e.stopPropagation();
            finishCleanly();
          }}
        >
          Pular
        </button>
      </div>
    </div>
  );
}
