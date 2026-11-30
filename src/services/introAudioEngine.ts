/**
 * Assinatura Sonora Cinematográfica da MERIDIAN (5.0s) — 100% Web Audio API (Custo R$ 0,00).
 *
 * 3 Camadas sincronizadas com a decupagem de diretor:
 * 1. Camada Tátil (0.0s – 3.5s): engrenagens pesadas de cronômetro marítimo + zumbido elétrico de projetor IMAX.
 * 2. Camada Sub-Grave (1.5s – 4.0s): crescendo analógico + órgão de tubos (40Hz–60Hz) com compressor protetor.
 * 3. Corte Seco & Lock-in (4.0s – 5.0s): corte instantâneo em 4.0s + impacto metálico de comporta de cofre
 *    no vácuo + reverberação cristalina de ~0.6s.
 */

export interface IntroAudioSession {
  state: 'running' | 'suspended' | 'unsupported';
  resumeAt: (elapsedSec: number) => Promise<boolean>;
  stop: () => void;
}

function createCrystalImpulse(ctx: AudioContext, durationSec = 0.72): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      // Decay exponencial cristalino com leve brilho de harmônicos altos
      const env = Math.pow(1 - t, 3.1);
      const shimmer = 0.7 + 0.3 * Math.sin(i * (ch === 0 ? 0.043 : 0.047));
      data[i] = (Math.random() * 2 - 1) * env * shimmer;
    }
  }
  return buffer;
}

function scheduleSoundscape(ctx: AudioContext, offsetSec: number): () => void {
  const now = ctx.currentTime;
  const startBase = now - Math.max(0, offsetSec);

  // Master bus com DynamicsCompressor para pressão sonora rica sem distorcer alto-falantes
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.88, now);

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-14, now);
  compressor.knee.setValueAtTime(12, now);
  compressor.ratio.setValueAtTime(6, now);
  compressor.attack.setValueAtTime(0.004, now);
  compressor.release.setValueAtTime(0.18, now);

  master.connect(compressor);
  compressor.connect(ctx.destination);

  // Sub-bus para Camadas 1 e 2 (sofre o CORTE SECO em t = 4.00s)
  const preCutBus = ctx.createGain();
  const cutTime = startBase + 4.0;
  preCutBus.gain.setValueAtTime(1.0, now);
  if (cutTime > now) {
    preCutBus.gain.setValueAtTime(1.0, Math.max(now, cutTime - 0.015));
    preCutBus.gain.linearRampToValueAtTime(0.0001, cutTime + 0.008);
  } else {
    preCutBus.gain.setValueAtTime(0.0001, now);
  }
  preCutBus.connect(master);

  const stopCallbacks: Array<() => void> = [];

  /* ==================== CAMADA 1: TÁTIL (0.0s – 3.5s) ==================== */
  if (offsetSec < 3.85) {
    // 1A. Zumbido elétrico de projetor IMAX ligando (118Hz + 236Hz filtrado)
    const humOsc1 = ctx.createOscillator();
    const humOsc2 = ctx.createOscillator();
    const humFilter = ctx.createBiquadFilter();
    const humGain = ctx.createGain();

    humOsc1.type = 'sawtooth';
    humOsc2.type = 'triangle';
    humOsc1.frequency.setValueAtTime(102, Math.max(now, startBase));
    humOsc1.frequency.exponentialRampToValueAtTime(120, Math.max(now + 0.02, startBase + 1.3));
    humOsc2.frequency.setValueAtTime(204, Math.max(now, startBase));
    humOsc2.frequency.exponentialRampToValueAtTime(240.6, Math.max(now + 0.02, startBase + 1.3));

    humFilter.type = 'bandpass';
    humFilter.frequency.setValueAtTime(190, now);
    humFilter.Q.setValueAtTime(2.6, now);

    humGain.gain.setValueAtTime(0.0001, Math.max(now, startBase));
    humGain.gain.linearRampToValueAtTime(0.095, Math.max(now + 0.05, startBase + 0.85));
    humGain.gain.setValueAtTime(0.095, Math.max(now + 0.06, startBase + 3.1));
    humGain.gain.exponentialRampToValueAtTime(0.018, Math.max(now + 0.08, startBase + 3.95));

    humOsc1.connect(humFilter);
    humOsc2.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(preCutBus);

    const humEnd = Math.max(now + 0.05, startBase + 4.02);
    humOsc1.start(Math.max(now, startBase));
    humOsc2.start(Math.max(now, startBase));
    humOsc1.stop(humEnd);
    humOsc2.stop(humEnd);
    stopCallbacks.push(() => {
      try {
        humOsc1.stop();
        humOsc2.stop();
      } catch {
        // ignore
      }
    });

    // 1B. Engrenagens pesadas de cronômetro marítimo antigo (pulsos mecânicos rítmicos)
    const tickInterval = 0.25; // 4 batidas/seg estilo cronômetro de precisão pesado
    for (let t = 0.08; t <= 3.55; t += tickInterval) {
      const tickTime = startBase + t;
      if (tickTime < now) continue;

      const isAccent = Math.round(t / tickInterval) % 2 === 0;
      const tickOsc = ctx.createOscillator();
      const tickFilter = ctx.createBiquadFilter();
      const tickGain = ctx.createGain();

      tickOsc.type = 'square';
      tickOsc.frequency.setValueAtTime(isAccent ? 1280 : 940, tickTime);
      tickOsc.frequency.exponentialRampToValueAtTime(isAccent ? 280 : 210, tickTime + 0.036);

      tickFilter.type = 'bandpass';
      tickFilter.frequency.setValueAtTime(isAccent ? 1650 : 1200, tickTime);
      tickFilter.Q.setValueAtTime(4.5, tickTime);

      const peak = (isAccent ? 0.14 : 0.085) * (0.65 + (t / 3.5) * 0.45);
      tickGain.gain.setValueAtTime(0.0001, tickTime);
      tickGain.gain.linearRampToValueAtTime(peak, tickTime + 0.003);
      tickGain.gain.exponentialRampToValueAtTime(0.0001, tickTime + 0.048);

      tickOsc.connect(tickFilter);
      tickFilter.connect(tickGain);
      tickGain.connect(preCutBus);

      tickOsc.start(tickTime);
      tickOsc.stop(tickTime + 0.055);
      stopCallbacks.push(() => {
        try {
          tickOsc.stop();
        } catch {
          // ignore
        }
      });
    }
  }

  /* ==================== CAMADA 2: SUB-GRAVE & ÓRGÃO (1.5s – 4.0s) ==================== */
  if (offsetSec < 3.98) {
    const swellStart = Math.max(now, startBase + 1.35);
    const swellPeak = Math.max(swellStart + 0.08, startBase + 3.96);

    const subOsc = ctx.createOscillator(); // 48Hz sub-grave (faixa 40-60Hz)
    const pipeFifth = ctx.createOscillator(); // 72Hz quinta de órgão de tubos
    const pipeOctave = ctx.createOscillator(); // 96Hz corpo analógico quente
    const pipeDetune = ctx.createOscillator(); // 96.6Hz largura analógica

    subOsc.type = 'sine';
    pipeFifth.type = 'sawtooth';
    pipeOctave.type = 'sawtooth';
    pipeDetune.type = 'triangle';

    subOsc.frequency.setValueAtTime(44, swellStart);
    subOsc.frequency.linearRampToValueAtTime(52, swellPeak);
    pipeFifth.frequency.setValueAtTime(66, swellStart);
    pipeFifth.frequency.linearRampToValueAtTime(78, swellPeak);
    pipeOctave.frequency.setValueAtTime(88, swellStart);
    pipeOctave.frequency.linearRampToValueAtTime(104, swellPeak);
    pipeDetune.frequency.setValueAtTime(88.6, swellStart);
    pipeDetune.frequency.linearRampToValueAtTime(104.7, swellPeak);

    const organFilter = ctx.createBiquadFilter();
    organFilter.type = 'lowpass';
    organFilter.frequency.setValueAtTime(85, swellStart);
    organFilter.frequency.exponentialRampToValueAtTime(420, swellPeak);
    organFilter.Q.setValueAtTime(1.8, swellStart);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, swellStart);
    subGain.gain.exponentialRampToValueAtTime(0.36, swellPeak);

    const pipeGain = ctx.createGain();
    pipeGain.gain.setValueAtTime(0.0001, swellStart);
    pipeGain.gain.exponentialRampToValueAtTime(0.18, swellPeak);

    subOsc.connect(subGain);
    subGain.connect(preCutBus);

    pipeFifth.connect(organFilter);
    pipeOctave.connect(organFilter);
    pipeDetune.connect(organFilter);
    organFilter.connect(pipeGain);
    pipeGain.connect(preCutBus);

    const organStop = Math.max(swellPeak + 0.06, startBase + 4.03);
    [subOsc, pipeFifth, pipeOctave, pipeDetune].forEach((o) => {
      o.start(swellStart);
      o.stop(organStop);
      stopCallbacks.push(() => {
        try {
          o.stop();
        } catch {
          // ignore
        }
      });
    });
  }

  /* ==================== CAMADA 3: CORTE SECO & LOCK-IN (4.0s – 5.0s) ==================== */
  if (offsetSec < 4.8) {
    const impactTime = Math.max(now + 0.01, startBase + 4.0);

    // Reverberação cristalina de ~0.65s
    const convolver = ctx.createConvolver();
    convolver.buffer = createCrystalImpulse(ctx, 0.72);

    const wetGain = ctx.createGain();
    wetGain.gain.setValueAtTime(0.42, impactTime);
    wetGain.gain.exponentialRampToValueAtTime(0.0001, impactTime + 0.92);

    convolver.connect(wetGain);
    wetGain.connect(master);

    // 3A. Sub-impacto de comporta de cofre se fechando no vácuo (98Hz -> 28Hz)
    const vaultSub = ctx.createOscillator();
    const vaultGain = ctx.createGain();
    vaultSub.type = 'sine';
    vaultSub.frequency.setValueAtTime(98, impactTime);
    vaultSub.frequency.exponentialRampToValueAtTime(28, impactTime + 0.34);

    vaultGain.gain.setValueAtTime(0.0001, impactTime);
    vaultGain.gain.linearRampToValueAtTime(0.56, impactTime + 0.006);
    vaultGain.gain.exponentialRampToValueAtTime(0.0001, impactTime + 0.56);

    vaultSub.connect(vaultGain);
    vaultGain.connect(master);
    vaultSub.start(impactTime);
    vaultSub.stop(impactTime + 0.6);

    // 3B. Impacto metálico inarmônico + cauda cristalina (meridiano travando)
    const metalFreqs = [312, 688, 1245, 2490];
    metalFreqs.forEach((freq, idx) => {
      const mOsc = ctx.createOscillator();
      const mGain = ctx.createGain();
      mOsc.type = idx < 2 ? 'triangle' : 'sine';
      mOsc.frequency.setValueAtTime(freq, impactTime);
      mOsc.frequency.exponentialRampToValueAtTime(freq * 0.96, impactTime + 0.45);

      const amp = idx === 0 ? 0.2 : idx === 1 ? 0.12 : 0.06;
      mGain.gain.setValueAtTime(0.0001, impactTime);
      mGain.gain.linearRampToValueAtTime(amp, impactTime + 0.004);
      mGain.gain.exponentialRampToValueAtTime(0.0001, impactTime + (idx >= 2 ? 0.62 : 0.28));

      mOsc.connect(mGain);
      mGain.connect(master);
      mGain.connect(convolver);

      mOsc.start(impactTime);
      mOsc.stop(impactTime + 0.68);
      stopCallbacks.push(() => {
        try {
          mOsc.stop();
        } catch {
          // ignore
        }
      });
    });

    stopCallbacks.push(() => {
      try {
        vaultSub.stop();
      } catch {
        // ignore
      }
    });
  }

  return () => {
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.08);
    } catch {
      // ignore
    }
    stopCallbacks.forEach((fn) => fn());
  };
}

export function startIntroAudioSession(initialOffsetSec = 0): IntroAudioSession {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return {
      state: 'unsupported',
      resumeAt: async () => false,
      stop: () => {},
    };
  }

  let ctx: AudioContext | null = null;
  let scheduled = false;
  let stopScheduled: (() => void) | null = null;

  try {
    ctx = new AudioCtx();
  } catch {
    return {
      state: 'unsupported',
      resumeAt: async () => false,
      stop: () => {},
    };
  }

  const ensureScheduled = (offset: number) => {
    if (!ctx || scheduled) return;
    scheduled = true;
    stopScheduled = scheduleSoundscape(ctx, offset);
  };

  if (ctx.state === 'running') {
    ensureScheduled(initialOffsetSec);
  } else {
    // Tenta retomar silenciosamente (funciona em PWAs instalados e após gesto prévio)
    void ctx
      .resume()
      .then(() => {
        if (ctx && ctx.state === 'running') {
          ensureScheduled(initialOffsetSec);
        }
      })
      .catch(() => {
        // Autoplay bloqueado — usuário pode ativar via botão discreto
      });
  }

  return {
    get state() {
      if (!ctx) return 'unsupported';
      return ctx.state === 'running' ? 'running' : 'suspended';
    },
    async resumeAt(elapsedSec: number) {
      if (!ctx) return false;
      try {
        await ctx.resume();
        if (ctx.state === 'running') {
          ensureScheduled(elapsedSec);
          return true;
        }
      } catch {
        // ignore
      }
      return false;
    },
    stop() {
      if (stopScheduled) {
        stopScheduled();
        stopScheduled = null;
      }
      if (ctx) {
        const closing = ctx;
        ctx = null;
        window.setTimeout(() => {
          void closing.close().catch(() => {});
        }, 120);
      }
    },
  };
}
