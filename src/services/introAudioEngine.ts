/**
 * Assinatura Sonora de 2 Tempos MERIDIAN — 100% Web Audio API (Custo R$ 0,00).
 * Disparada aos 3.0s quando o vídeo `./intro.mp4` não possui faixa de áudio própria:
 * - Tempo 1 (0.0s relativo / 3.0s da intro): batida sub-grave orgânica (madeira oca / tambor profundo).
 * - Tempo 2 (+0.3s relativo / 3.3s da intro): toque metálico limpo e grave de bronze (travamento de bússola)
 *   com reverberação atmosférica limpa até o fade-out em 5.0s.
 */

export interface TwoBeatAudioController {
  unlock: () => void;
  playTwoBeatHitNow: () => void;
  stop: () => void;
}

function createAtmosphericReverb(ctx: AudioContext, durationSec = 1.45): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const decay = Math.pow(1 - t, 2.7);
      const raw = (Math.random() * 2 - 1) * decay;
      lp = lp * 0.68 + raw * 0.32;
      data[i] = lp;
    }
  }
  return buffer;
}

export function createTwoBeatAudioController(): TwoBeatAudioController {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return {
      unlock: () => {},
      playTwoBeatHitNow: () => {},
      stop: () => {},
    };
  }

  let ctx: AudioContext | null = null;
  let played = false;
  let masterGain: GainNode | null = null;

  try {
    ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    ctx = null;
  }

  const triggerHit = () => {
    if (!ctx || played) return;
    played = true;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.92, now);
    master.gain.setValueAtTime(0.92, now + 1.55);
    master.gain.linearRampToValueAtTime(0.0001, now + 1.95);
    masterGain = master;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-12, now);
    compressor.knee.setValueAtTime(14, now);
    compressor.ratio.setValueAtTime(5, now);
    compressor.attack.setValueAtTime(0.004, now);
    compressor.release.setValueAtTime(0.16, now);

    master.connect(compressor);
    compressor.connect(ctx.destination);

    const reverb = ctx.createConvolver();
    reverb.buffer = createAtmosphericReverb(ctx, 1.45);
    const reverbGain = ctx.createGain();
    reverbGain.gain.setValueAtTime(0.42, now);
    reverb.connect(reverbGain);
    reverbGain.connect(master);

    /* TEMPO 1 (3.0s): Batida sub-grave orgânica (madeira oca / tambor profundo) */
    const t1 = now + 0.01;
    const subBody = ctx.createOscillator();
    const subGain = ctx.createGain();
    subBody.type = 'sine';
    subBody.frequency.setValueAtTime(74, t1);
    subBody.frequency.exponentialRampToValueAtTime(44, t1 + 0.28);

    subGain.gain.setValueAtTime(0.0001, t1);
    subGain.gain.linearRampToValueAtTime(0.64, t1 + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, t1 + 0.54);

    subBody.connect(subGain);
    subGain.connect(master);
    subBody.start(t1);
    subBody.stop(t1 + 0.58);

    [148, 232].forEach((freq, idx) => {
      if (!ctx) return;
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
      wGain.gain.linearRampToValueAtTime(idx === 0 ? 0.35 : 0.19, t1 + 0.004);
      wGain.gain.exponentialRampToValueAtTime(0.0001, t1 + 0.22);

      wOsc.connect(wFilter);
      wFilter.connect(wGain);
      wGain.connect(master);
      wGain.connect(reverb);

      wOsc.start(t1);
      wOsc.stop(t1 + 0.26);
    });

    /* TEMPO 2 (+0.3s / 3.3s): Toque metálico limpo e grave de bronze (travamento de bússola) */
    const t2 = t1 + 0.3;
    const bronzePartials = [
      { freq: 220, amp: 0.26, decay: 1.35, type: 'sine' as OscillatorType },
      { freq: 440, amp: 0.17, decay: 1.18, type: 'triangle' as OscillatorType },
      { freq: 659.25, amp: 0.11, decay: 1.0, type: 'sine' as OscillatorType },
      { freq: 1174.66, amp: 0.075, decay: 0.82, type: 'sine' as OscillatorType },
      { freq: 1760, amp: 0.045, decay: 0.65, type: 'sine' as OscillatorType },
    ];

    bronzePartials.forEach((p) => {
      if (!ctx) return;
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
    });
  };

  return {
    unlock() {
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    },
    playTwoBeatHitNow() {
      if (!ctx) return;
      if (ctx.state === 'running') {
        triggerHit();
      } else {
        void ctx
          .resume()
          .then(() => {
            if (ctx && ctx.state === 'running') triggerHit();
          })
          .catch(() => {});
      }
    },
    stop() {
      if (ctx && masterGain) {
        try {
          masterGain.gain.cancelScheduledValues(ctx.currentTime);
          masterGain.gain.setValueAtTime(masterGain.gain.value, ctx.currentTime);
          masterGain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.08);
        } catch {
          // ignore
        }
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
