import { PIPER_VOICE, renderDownloadedVoice } from './downloadableVoice';
export type MeridianVoiceMode = 'voice' | 'sounds';

const VOICE_MODE_KEY = 'meridian_voice_output_mode_v2';
const VOICE_NAME_KEY = 'meridian_voice_selected_name_v2';

let cachedVoices: SpeechSynthesisVoice[] = [];
let audioCtx: AudioContext | null = null;

function refreshVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  cachedVoices = window.speechSynthesis.getVoices() || [];
  return cachedVoices;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    refreshVoices();
  };
}

export function getSavedNeuralVoiceMode(): MeridianVoiceMode {
  try {
    const v = localStorage.getItem(VOICE_MODE_KEY);
    if (v === 'sounds' || v === 'voice') return v;
  } catch {
    // ignore
  }
  return 'voice';
}

export function saveNeuralVoiceMode(mode: MeridianVoiceMode): void {
  try {
    localStorage.setItem(VOICE_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export function getSavedVoiceName(): string {
  try {
    return localStorage.getItem(VOICE_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveVoiceName(name: string): void {
  try {
    if (name) localStorage.setItem(VOICE_NAME_KEY, name);
    else localStorage.removeItem(VOICE_NAME_KEY);
  } catch {
    // ignore
  }
}

export function listPtBrVoices(): SpeechSynthesisVoice[] {
  const all = refreshVoices();
  return all.filter((v) => v.localService && /^pt[-_]br$/i.test(v.lang));
}

function selectApprovedPtBrVoice(): SpeechSynthesisVoice | null {
  const ptVoices = listPtBrVoices();
  const manualName = getSavedVoiceName();
  const female = /female|feminina|francisca|thalita|luciana|joana|maria|hel[oô][ií]sa|vitoria|vitória|raquel|fernanda/i;
  const brazil = ptVoices.filter(v => /^pt[-_]br/i.test(v.lang));
  return ptVoices.find(v => v.voiceURI === manualName) ?? ptVoices.find(v => v.name === manualName) ??
    brazil.find(v => female.test(v.name)) ?? ptVoices.find(v => female.test(v.name)) ??
    brazil[0] ?? ptVoices[0] ?? null;
}

export function unlockMeridianAudio(): void {
  if (typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx && !audioCtx) audioCtx = new Ctx();
    if (audioCtx?.state === 'suspended') void audioCtx.resume();
  } catch {
    // ignore
  }
}

export function playVoiceCue(type: 'start' | 'success' | 'error'): void {
  if (typeof window === 'undefined') return;
  try {
    unlockMeridianAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.type = 'sine';

    if (type === 'start') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(740, now + 0.09);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.start(now);
      osc.stop(now + 0.11);
    } else if (type === 'success') {
      osc.frequency.setValueAtTime(587, now);
      osc.frequency.setValueAtTime(880, now + 0.08);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      osc.frequency.setValueAtTime(300, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.14);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    }
  } catch {
    // ignore
  }
}

let finishSpeech: (() => void) | undefined;

export function stopMeridianVoice(): void {
  finishSpeech?.();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export async function speakMeridianNeural(
  text: string,
  _unusedKey?: string,
  options?: {
    overrideMode?: MeridianVoiceMode;
    isError?: boolean;
    onProgress?: (msg: string) => void;
    onAudioStart?: () => void;
    onAudioEnd?: () => void;
  }
): Promise<{ usedFallback: boolean; fallbackReason?: string }> {
  const mode = options?.overrideMode || getSavedNeuralVoiceMode();
  const clean = String(text || '')
    .replace(/\*\*/g, '')
    .replace(/[#`]/g, '')
    .trim();

  stopMeridianVoice();

  if (mode === 'sounds' || !clean || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    playVoiceCue(options?.isError ? 'error' : 'success');
    options?.onAudioEnd?.();
    return { usedFallback: true };
  }

  const voice = selectApprovedPtBrVoice();
  if (getSavedVoiceName() === PIPER_VOICE) {
    try {
      options?.onProgress?.('Preparando voz local…');
      const blob = await renderDownloadedVoice(clean, options?.onProgress);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      return await new Promise(resolve => {
        const finish = (reason?: string) => {
          audio.pause(); URL.revokeObjectURL(url); finishSpeech = undefined;
          options?.onAudioEnd?.(); resolve({ usedFallback: !!reason, fallbackReason: reason });
        };
        finishSpeech = () => finish();
        audio.onended = () => finish();
        audio.onerror = () => finish('Não foi possível reproduzir a voz neste aparelho.');
        audio.onplaying = () => options?.onAudioStart?.();
        void audio.play().catch(error => finish(String(error)));
      });
    } catch (error) {
      options?.onAudioEnd?.();
      return { usedFallback: true, fallbackReason: String(error) };
    }
  }
  if (!voice) {
    // Fallback automático anti-voz-robótica: usa apenas sinal sonoro sutil
    playVoiceCue(options?.isError ? 'error' : 'success');
    options?.onAudioEnd?.();
    return { usedFallback: true, fallbackReason: 'Nenhuma voz local pt-BR disponível. Instale uma voz portuguesa brasileira nas configurações de voz do sistema; a resposta textual continua disponível.' };
  }

  return new Promise((resolve) => {
    const utter = new SpeechSynthesisUtterance(clean);
    utter.voice = voice;
    utter.lang = voice.lang || 'pt-BR';
    utter.rate = 1.05;
    utter.pitch = 0.98;
    utter.onstart = () => options?.onAudioStart?.();
    const finish = (failed = false) => {
      finishSpeech = undefined;
      utter.onend = utter.onerror = null;
      options?.onAudioEnd?.();
      resolve({ usedFallback: failed });
    };
    finishSpeech = finish;
    utter.onend = () => finish();
    utter.onerror = () => {
      playVoiceCue('error');
      finish(true);
    };
    window.speechSynthesis.speak(utter);
  });
}
