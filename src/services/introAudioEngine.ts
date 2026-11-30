/**
 * Assinatura Sonora Exclusiva MERIDIAN (5.0s) — 100% Web Audio API (Custo R$ 0,00).
 *
 * - 0.0s a 3.5s: Ambiência orgânica da Amazônia (fluxo suave de água do Rio Amazonas +
 *   vento passando pela câmera com filtro low-pass fechando na subida + cantos distantes).
 * - 3.5s a 5.0s (Marca sonora de 2 tempos exclusiva):
 *   * Corte seco da ambiência em 3.48s.
 *   * Tempo 1 (3.50s): Impacto sub-grave profundo e orgânico (madeira oca / tambor ressonante).
 *   * Tempo 2 (3.80s): Toque metálico cristalino e grave de bronze (travamento de bússola)
 *     com reverberação atmosférica limpa até o fade-out final em 5.0s.
 */

export interface IntroAudioSession {
  unlockAndSync: (elapsedSec: number) => void;
  stop: () => void;
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number, pink = true): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const out = buffer.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      if (!pink) {
        out[i] = white * 0.4;
      } else {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.065;
        b6 = white * 0.115926;
      }
    }
  }
  return buffer;
}

function createAtmosphericReverb(ctx: AudioContext, durationSec = 1.25): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const decay = Math.pow(1 - t, 2.75);
      const raw = (Math.random() * 2 - 1) * decay;
      lp = lp * 0.68 + raw * 0.32;
      data[i] = lp;
    }
  }
  return buffer;
}

function scheduleAmazonSoundscape(ctx: AudioContext, offsetSec: number): () => void {
  const now = ctx.currentTime;
  const startBase = now - Math.max(0, offsetSec);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.92, now);

  // Fade-out limpo no fechamento em 5.0s
  const fadeStart = startBase + 4.72;
  const fadeEnd = startBase + 5.08;
  if (fadeEnd > now) {
    master.gain.setValueAtTime(0.92, Math.max(now, fadeStart));
    master.gain.linearRampToValueAtTime(0.0001, Math.max(now + 0.05, fadeEnd));
  }

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-12, now);
  compressor.knee.setValueAtTime(14, now);
  compressor.ratio.setValueAtTime(5, now);
  compressor.attack.setValueAtTime(0.004, now);
  compressor.release.setValueAtTime(0.16, now);

  master.connect(compressor);
  compressor.connect(ctx.destination);

  const stopCallbacks: Array<() => void> = [];

  /* ==================== 0.0s – 3.5s: AMBIÊNCIA AMAZÔNICA ==================== */
  if (offsetSec < 3.45) {
    const ambienceBus = ctx.createGain();
    const cutAt = Math.max(now + 0.02, startBase + 3.47);
    ambienceBus.gain.setValueAtTime(0.0001, Math.max(now, startBase));
    ambienceBus.gain.linearRampToValueAtTime(1.0, Math.max(now + 0.05, startBase + 0.55));
    ambienceBus.gain.setValueAtTime(1.0, Math.max(now + 0.06, startBase + 3.32));
    // Corte seco antes do impacto em 3.5s
    ambienceBus.gain.linearRampToValueAtTime(0.0001, cutAt);
    ambienceBus.connect(master);

    const noiseBuffer = createNoiseBuffer(ctx, 4.0, true);

    // 1. Fluxo suave da água do Rio Amazonas (0.0s – 2.7s, reduzindo conforme o drone ganha altitude)
    const riverSrc = ctx.createBufferSource();
    riverSrc.buffer = noiseBuffer;
    const riverFilter = ctx.createBiquadFilter();
    riverFilter.type = 'bandpass';
    riverFilter.frequency.setValueAtTime(620, Math.max(now, startBase));
    riverFilter.frequency.linearRampToValueAtTime(420, Math.max(now + 0.05, startBase + 2.6));
    riverFilter.Q.setValueAtTime(0.85, now);

    const riverGain = ctx.createGain();
    riverGain.gain.setValueAtTime(0.32, Math.max(now, startBase));
    riverGain.gain.setValueAtTime(0.32, Math.max(now + 0.05, startBase + 1.65));
    riverGain.gain.exponentialRampToValueAtTime(0.03, Math.max(now + 0.1, startBase + 3.1));

    riverSrc.connect(riverFilter);
    riverFilter.connect(riverGain);
    riverGain.connect(ambienceBus);
    riverSrc.start(Math.max(now, startBase));
    riverSrc.stop(cutAt + 0.04);
    stopCallbacks.push(() => {
      try {
        riverSrc.stop();
      } catch {
        // ignore
      }
    });

    // 2. Vento aéreo passando pela câmera (abre na subida 1.8s–2.6s e fecha low-pass até 3.47s)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.setValueAtTime(360, Math.max(now, startBase));
    windFilter.frequency.exponentialRampToValueAtTime(
      1150,
      Math.max(now + 0.05, startBase + 2.35)
    );
    windFilter.frequency.exponentialRampToValueAtTime(
      175,
      Math.max(now + 0.08, startBase + 3.45)
    );
    windFilter.Q.setValueAtTime(1.4, now);

    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.14, Math.max(now, startBase));
    windGain.gain.linearRampToValueAtTime(0.46, Math.max(now + 0.06, startBase + 2.45));
    windGain.gain.linearRampToValueAtTime(0.18, cutAt);

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(ambienceBus);
    windSrc.start(Math.max(now, startBase));
    windSrc.stop(cutAt + 0.04);
    stopCallbacks.push(() => {
      try {
        windSrc.stop();
      } catch {
        // ignore
      }
    });

    // 3. Cantos distantes de pássaros da floresta no entardecer (muito sutis entre 0.55s e 2.0s)
    const birdCalls = [
      { t: 0.62, f1: 2480, f2: 1960, dur: 0.16, gain: 0.022 },
      { t: 0.84, f1: 2620, f2: 2120, dur: 0.14, gain: 0.018 },
      { t: 1.55, f1: 2150, f2: 1740, dur: 0.19, gain: 0.015 },
    ];
    for (const call of birdCalls) {
      const callTime = startBase + call.t;
      if (callTime < now) continue;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(call.f1, callTime);
      osc.frequency.exponentialRampToValueAtTime(call.f2, callTime + call.dur);

      g.gain.setValueAtTime(0.0001, callTime);
      g.gain.linearRampToValueAtTime(call.gain, callTime + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, callTime + call.dur);

      osc.connect(g);
      g.connect(ambienceBus);
      osc.start(callTime);
      osc.stop(callTime + call.dur + 0.02);
      stopCallbacks.push(() => {
        try {
          osc.stop();
        } catch {
          // ignore
        }
      });
    }
  }

  /* ==================== 3.5s – 5.0s: MARCA SONORA DE 2 TEMPOS ==================== */
  const reverb = ctx.createConvolver();
  reverb.buffer = createAtmosphericReverb(ctx, 1.35);
  const reverbGain = ctx.createGain();
  reverbGain.gain.setValueAtTime(0.42, now);
  reverb.connect(reverbGain);
  reverbGain.connect(master);

  // TEMPO 1 (3.50s): Impacto sub-grave orgânico de madeira oca / tambor ressonante
  const beat1 = startBase + 3.5;
  if (beat1 + 0.35 > now) {
    const t1 = Math.max(now + 0.008, beat1);

    // Corpo sub-grave ressonante (68Hz -> 44Hz)
    const subBody = ctx.createOscillator();
    const subGain = ctx.createGain();
    subBody.type = 'sine';
    subBody.frequency.setValueAtTime(72, t1);
    subBody.frequency.exponentialRampToValueAtTime(44, t1 + 0.28);

    subGain.gain.setValueAtTime(0.0001, t1);
    subGain.gain.linearRampToValueAtTime(0.62, t1 + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, t1 + 0.52);

    subBody.connect(subGain);
    subGain.connect(master);
    subBody.start(t1);
    subBody.stop(t1 + 0.56);

    // Ressonância de madeira oca (148Hz + 232Hz com filtro passa-banda quente)
    const woodFreqs = [148, 232];
    woodFreqs.forEach((freq, idx) => {
      const wOsc = ctx.createOscillator();
      const wFilter = ctx.createBiquadFilter();
      const wGain = ctx.createGain();

      wOsc.type = 'triangle';
      wOsc.frequency.setValueAtTime(freq, t1);
      wOsc.frequency.exponentialRampToValueAtTime(freq * 0.84, t1 + 0.14);

      wFilter.type = 'bandpass';
      wFilter.frequency.setValueAtTime(freq * 1.1, t1);
      wFilter.Q.setValueAtTime(3.2, t1);

      wGain.gain.setValueAtTime(0.0001, t1);
      wGain.gain.linearRampToValueAtTime(idx === 0 ? 0.34 : 0.18, t1 + 0.004);
      wGain.gain.exponentialRampToValueAtTime(0.0001, t1 + 0.22);

      wOsc.connect(wFilter);
      wFilter.connect(wGain);
      wGain.connect(master);
      wGain.connect(reverb);

      wOsc.start(t1);
      wOsc.stop(t1 + 0.26);
      stopCallbacks.push(() => {
        try {
          wOsc.stop();
        } catch {
          // ignore
        }
      });
    });

    stopCallbacks.push(() => {
      try {
        subBody.stop();
      } catch {
        // ignore
      }
    });
  }

  // TEMPO 2 (3.80s): Toque metálico cristalino e grave de bronze (travamento de bússola)
  const beat2 = startBase + 3.8;
  if (beat2 + 0.9 > now) {
    const t2 = Math.max(now + 0.012, beat2);

    // Parciais característicos de sino/bússola de bronze (fundamental grave + brilho cristalino)
    const bronzePartials = [
      { freq: 220, amp: 0.24, decay: 1.12, type: 'sine' as OscillatorType },
      { freq: 440, amp: 0.16, decay: 0.98, type: 'triangle' as OscillatorType },
      { freq: 659.25, amp: 0.11, decay: 0.85, type: 'sine' as OscillatorType },
      { freq: 1174.66, amp: 0.075, decay: 0.72, type: 'sine' as OscillatorType },
      { freq: 1760, amp: 0.045, decay: 0.58, type: 'sine' as OscillatorType },
    ];

    bronzePartials.forEach((p) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq, t2);
      osc.frequency.exponentialRampToValueAtTime(p.freq * 0.996, t2 + p.decay);

      gain.gain.setValueAtTime(0.0001, t2);
      gain.gain.linearRampToValueAtTime(p.amp, t2 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t2 + p.decay);

      osc.connect(gain);
      gain.connect(master);
      gain.connect(reverb);

      osc.start(t2);
      osc.stop(t2 + p.decay + 0.05);
      stopCallbacks.push(() => {
        try {
          osc.stop();
        } catch {
          // ignore
        }
      });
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
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return {
      unlockAndSync: () => {},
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
      unlockAndSync: () => {},
      stop: () => {},
    };
  }

  const ensureScheduled = (offset: number) => {
    if (!ctx || scheduled) return;
    scheduled = true;
    stopScheduled = scheduleAmazonSoundscape(ctx, offset);
  };

  if (ctx.state === 'running') {
    ensureScheduled(initialOffsetSec);
  } else {
    void ctx
      .resume()
      .then(() => {
        if (ctx && ctx.state === 'running') {
          ensureScheduled(initialOffsetSec);
        }
      })
      .catch(() => {
        // Caso o navegador exija gesto prévio, unlockAndSync libera no primeiro toque/clique
      });
  }

  return {
    unlockAndSync(elapsedSec: number) {
      if (!ctx || scheduled) return;
      void ctx
        .resume()
        .then(() => {
          if (ctx && ctx.state === 'running') {
            ensureScheduled(elapsedSec);
          }
        })
        .catch(() => {});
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
