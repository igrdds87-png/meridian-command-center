import { useCallback, useEffect, useRef, useState } from 'react';
import { MeridianEmblem } from './MeridianLogo';
import {
  createTwoBeatAudioController,
  type TwoBeatAudioController,
} from '../services/introAudioEngine';

interface MeridianIntroSplashProps {
  onFinish: () => void;
  videoSrc?: string;
}

interface ExtendedVideoElement extends HTMLVideoElement {
  mozHasAudio?: boolean;
  webkitAudioDecodedByteCount?: number;
  audioTracks?: { length: number };
}

const DEFAULT_VIDEO_SRC = './intro.mp4';
const BRAND_REVEAL_MS = 3000;
const FADE_START_MS = 4550;
const TOTAL_DURATION_MS = 5050;

function videoHasAudioTrack(vid: ExtendedVideoElement | null): boolean {
  if (!vid) return false;
  if (typeof vid.mozHasAudio === 'boolean') return vid.mozHasAudio;
  if (vid.audioTracks && typeof vid.audioTracks.length === 'number') {
    return vid.audioTracks.length > 0;
  }
  if (typeof vid.webkitAudioDecodedByteCount === 'number') {
    return vid.webkitAudioDecodedByteCount > 0;
  }
  return false;
}

export function MeridianIntroSplash({
  onFinish,
  videoSrc = DEFAULT_VIDEO_SRC,
}: MeridianIntroSplashProps) {
  const videoRef = useRef<ExtendedVideoElement | null>(null);
  const audioCtrlRef = useRef<TwoBeatAudioController | null>(null);
  const finishedRef = useRef(false);
  const brandTriggeredRef = useRef(false);

  const [videoFailed, setVideoFailed] = useState(false);
  const [brandVisible, setBrandVisible] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);

  const finishCleanly = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setFadingOut(true);
    audioCtrlRef.current?.stop();
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // ignore
      }
    }
    window.setTimeout(() => {
      onFinish();
    }, 440);
  }, [onFinish]);

  const triggerBrandAndAudioIfNeeded = useCallback(() => {
    if (brandTriggeredRef.current) return;
    brandTriggeredRef.current = true;
    setBrandVisible(true);

    // Se o vídeo não carregou ou não tem áudio próprio (ou foi silenciado pelo navegador),
    // dispara a assinatura sonora de 2 tempos (madeira oca em 3.0s + bronze em 3.3s)
    const vid = videoRef.current;
    const hasNativeSound = !videoFailed && vid && !vid.muted && videoHasAudioTrack(vid);
    if (!hasNativeSound) {
      audioCtrlRef.current?.playTwoBeatHitNow();
    }
  }, [videoFailed]);

  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setBrandVisible(true);
      const id = window.setTimeout(finishCleanly, 1000);
      return () => window.clearTimeout(id);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishCleanly();
    };
    window.addEventListener('keydown', onKeyDown);

    const audioCtrl = createTwoBeatAudioController();
    audioCtrlRef.current = audioCtrl;

    const unlockGesture = () => audioCtrl.unlock();
    window.addEventListener('pointerdown', unlockGesture, { once: true, passive: true });
    window.addEventListener('keydown', unlockGesture, { once: true });

    // Tenta iniciar o vídeo com áudio ATIVADO por padrão
    const vid = videoRef.current;
    if (vid) {
      vid.muted = false;
      void vid.play().catch(() => {
        // Se o navegador exigir gesto para áudio no primeiro carregamento sem PIN, reproduz sem travar
        if (videoRef.current) {
          videoRef.current.muted = true;
          void videoRef.current.play().catch(() => {
            setVideoFailed(true);
          });
        }
      });
    }

    // Garantia de timing exato: 3.0s marca no céu, 4.55s fade-out, 5.05s encerra
    const revealTimer = window.setTimeout(() => {
      triggerBrandAndAudioIfNeeded();
    }, BRAND_REVEAL_MS);

    const fadeTimer = window.setTimeout(() => {
      if (!finishedRef.current) setFadingOut(true);
    }, FADE_START_MS);

    const endTimer = window.setTimeout(() => {
      finishCleanly();
    }, TOTAL_DURATION_MS);

    return () => {
      window.clearTimeout(revealTimer);
      window.clearTimeout(fadeTimer);
      window.clearTimeout(endTimer);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', unlockGesture);
      window.removeEventListener('keydown', unlockGesture);
      audioCtrl.stop();
    };
  }, [finishCleanly, triggerBrandAndAudioIfNeeded]);

  return (
    <div className={`meridian-intro-overlay ${fadingOut ? 'fading' : ''}`} role="presentation">
      {/* Player de Vídeo Cinematográfico em Tela Cheia (./intro.mp4) */}
      {!videoFailed && (
        <video
          ref={videoRef}
          className="meridian-intro-video"
          src={videoSrc}
          playsInline
          autoPlay
          preload="auto"
          onTimeUpdate={(e) => {
            if (e.currentTarget.currentTime >= 3.0) {
              triggerBrandAndAudioIfNeeded();
            }
          }}
          onEnded={finishCleanly}
          onError={() => setVideoFailed(true)}
        />
      )}

      {/* Sobreposição Vetorial Minimalista no Céu (3.0s a 5.0s — sem caixas ou fundos escuros) */}
      <div className="meridian-intro-stage">
        <div className={`meridian-intro-sky-brand ${brandVisible ? 'visible' : ''}`}>
          <div className="meridian-intro-compass">
            <MeridianEmblem size={62} color="#FBF8F1" />
          </div>
          <div className="meridian-intro-serif" aria-label="MERIDIAN">
            MERIDIAN
          </div>
        </div>
      </div>

      {/* Único controle: botão discreto PULAR no canto inferior direito */}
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
