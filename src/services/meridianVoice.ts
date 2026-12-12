export type MeridianVoiceMode = 'voice' | 'sounds';

const VOICE_MODE_KEY = 'meridian_voice_output_mode_v2';
const VOICE_NAME_KEY = 'meridian_voice_selected_name_v2';

const NEURAL_PRIORITY_RE =
  /(natural|neural|online|francisca|thalita|antonio|luciana|joana|siri|enhanced)/i;
const ROBOTIC_BLACKLIST_RE = /google\s+portugu[eê]s\s+do\s+brasil/i;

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
  return all.filter((v) => /^pt[-_]?br/i.test(v.lang) || /portugu[eê]s.*brasil/i.test(v.name));
}

function selectApprovedPtBrVoice(): SpeechSynthesisVoice | null {
  const ptVoices = listPtBrVoices();
  const manualName = getSavedVoiceName();
  if (manualName) {
    const manual = ptVoices.find((v) => v.name === manualName);
    if (manual && !ROBOTIC_BLACKLIST_RE.test(manual.name)) return manual;
  }
  // Filtro estrito: apenas vozes neurais/naturais aprovadas, bloqueando voz robótica padrão
  const approved = ptVoices.find(
    (v) => NEURAL_PRIORITY_RE.test(v.name) && !ROBOTIC_BLACKLIST_RE.test(v.name)
  );
  return approved || null;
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

export function stopMeridianVoice(): void {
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
  if (!voice) {
    // Fallback automático anti-voz-robótica: usa apenas sinal sonoro sutil
    playVoiceCue(options?.isError ? 'error' : 'success');
    options?.onAudioEnd?.();
    return { usedFallback: true };
  }

  return new Promise((resolve) => {
    const utter = new SpeechSynthesisUtterance(clean);
    utter.voice = voice;
    utter.lang = voice.lang || 'pt-BR';
    utter.rate = 1.05;
    utter.pitch = 0.98;
    utter.onstart = () => options?.onAudioStart?.();
    utter.onend = () => {
      options?.onAudioEnd?.();
      resolve({ usedFallback: false });
    };
    utter.onerror = () => {
      playVoiceCue('error');
      options?.onAudioEnd?.();
      resolve({ usedFallback: true });
    };
    window.speechSynthesis.speak(utter);
  });
}
