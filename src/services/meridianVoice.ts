/**
 * Motor de Voz Neural da Meridian via Puter.js (puter.ai.txt2speech — Custo R$ 0,00, sem chave, sem CORS)
 * - Vozes neurais femininas em pt-BR: "Camila" (padrão) e "Vitória" (engine: "neural")
 * - Quebra textos longos em blocos de até 400 caracteres reproduzidos em sequência (aguardando onended)
 * - Fallback discreto em último recurso para window.speechSynthesis fatiado em ≤160 caracteres (aguardando onend)
 */

export type MeridianVoiceMode = 'Camila' | 'Vitória';

export interface MeridianSpeakResult {
  usedNeural: boolean;
  fallbackReason?: string;
}

export interface MeridianSpeakOptions {
  overrideMode?: MeridianVoiceMode;
  onAudioStart?: () => void;
  onAudioEnd?: () => void;
  onProgress?: (statusText: string) => void;
}

interface PuterAiApi {
  txt2speech: (
    text: string,
    options?: { language?: string; voice?: string; engine?: string }
  ) => Promise<HTMLAudioElement>;
}

interface WindowWithPuter extends Window {
  puter?: {
    ai?: PuterAiApi;
  };
}

const VOICE_MODE_KEY = 'meridian_cc_puter_voice_v1';
const PUTER_SDK_URL = 'https://js.puter.com/v2/';
const MAX_PUTER_CHUNK = 400;
const MAX_LOCAL_CHUNK = 160;

const EXCLUDED_MALE_PATTERNS = [
  'antonio',
  'antônio',
  'daniel',
  'humberto',
  'fabio',
  'fábio',
  'nicolau',
  'julio',
  'júlio',
  'thiago',
  'lucas',
  'felipe',
  'ricardo',
  'male',
  'masculino',
];

const PREFERRED_FEMALE_VOICES = [
  'microsoft francisca',
  'microsoft thalita',
  'francisca',
  'thalita',
  'google português do brasil',
  'google portugues do brasil',
  'vitória',
  'vitoria',
  'camila',
  'raquel',
];

let activeAudioEl: HTMLAudioElement | null = null;
let playbackToken = 0;
let lockedFemaleVoice: SpeechSynthesisVoice | null = null;
let puterLoadPromise: Promise<PuterAiApi | null> | null = null;

export function getSavedNeuralVoiceMode(): MeridianVoiceMode {
  try {
    const val = localStorage.getItem(VOICE_MODE_KEY);
    if (val === 'Camila' || val === 'Vitória') return val;
  } catch {
    // ignora
  }
  return 'Camila';
}

export function saveNeuralVoiceMode(mode: MeridianVoiceMode): void {
  try {
    localStorage.setItem(VOICE_MODE_KEY, mode);
  } catch {
    // ignora
  }
}

/**
 * Remove símbolos de Markdown (*, #, crases), links e emojis antes da síntese de voz.
 */
export function sanitizeTextForSpeech(raw: string): string {
  return String(raw || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/[*#_~>`]/g, ' ')
    .replace(/^\s*[-•–—]\s+/gm, '')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function chunkText(text: string, maxLen: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  let rem = clean;

  while (rem.length > maxLen) {
    const slice = rem.slice(0, maxLen);
    let idx = -1;
    for (let i = slice.length - 1; i >= Math.min(30, maxLen - 1); i -= 1) {
      const c = slice[i];
      if (
        (c === '.' || c === '!' || c === '?' || c === ';') &&
        (i === slice.length - 1 || slice[i + 1] === ' ')
      ) {
        idx = i + 1;
        break;
      }
    }
    if (idx === -1) {
      const sp = slice.lastIndexOf(' ');
      idx = sp > 20 ? sp : maxLen;
    }
    chunks.push(rem.slice(0, idx).trim());
    rem = rem.slice(idx).trim();
  }
  if (rem) chunks.push(rem);
  return chunks.filter(Boolean);
}

/**
 * Garante que o SDK Puter.js esteja carregado em window.puter.ai.txt2speech.
 */
async function ensurePuterLoaded(): Promise<PuterAiApi | null> {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithPuter;
  if (win.puter?.ai?.txt2speech) return win.puter.ai;

  if (!puterLoadPromise) {
    puterLoadPromise = new Promise<PuterAiApi | null>((resolve) => {
      const existing = document.querySelector<HTMLScriptElement>(
        `script[src="${PUTER_SDK_URL}"]`
      );
      const finish = () => resolve((window as WindowWithPuter).puter?.ai || null);

      if (existing) {
        if ((window as WindowWithPuter).puter?.ai?.txt2speech) {
          finish();
          return;
        }
        existing.addEventListener('load', finish, { once: true });
        existing.addEventListener('error', () => resolve(null), { once: true });
        window.setTimeout(finish, 4000);
        return;
      }

      const script = document.createElement('script');
      script.src = PUTER_SDK_URL;
      script.async = true;
      script.onload = finish;
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
      window.setTimeout(finish, 5000);
    }).then((api) => {
      if (!api) puterLoadPromise = null;
      return api;
    });
  }

  return puterLoadPromise;
}

export function unlockMeridianAudio(): void {
  // Pré-carrega o SDK Puter no primeiro gesto do usuário se necessário
  void ensurePuterLoaded();
}

/**
 * Pausa e zera imediatamente qualquer áudio Puter.js ou fila local em reprodução.
 */
export function stopMeridianVoice(): void {
  playbackToken += 1;
  if (activeAudioEl) {
    try {
      activeAudioEl.onplaying = null;
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // ignora
    }
    activeAudioEl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignora
    }
  }
}

function playPuterAudioElement(
  audio: HTMLAudioElement,
  token: number,
  onStart?: () => void
): Promise<boolean> {
  return new Promise((resolve) => {
    if (token !== playbackToken) {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignora
      }
      resolve(false);
      return;
    }

    activeAudioEl = audio;
    let started = false;
    const triggerStart = () => {
      if (!started) {
        started = true;
        onStart?.();
      }
    };

    const finish = (ok: boolean) => {
      audio.onplaying = null;
      audio.onended = null;
      audio.onerror = null;
      if (activeAudioEl === audio) activeAudioEl = null;
      resolve(ok);
    };

    audio.onplaying = triggerStart;
    audio.onended = () => {
      triggerStart();
      finish(true);
    };
    audio.onerror = () => {
      triggerStart();
      finish(false);
    };

    void audio.play().catch(() => {
      triggerStart();
      finish(false);
    });
  });
}

async function ensureLockedFemalePtBrVoice(): Promise<SpeechSynthesisVoice | null> {
  if (lockedFemaleVoice) return lockedFemaleVoice;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;

  const pick = () => {
    const all = window.speechSynthesis.getVoices() || [];
    const females = all.filter((v) => {
      const lang = (v.lang || '').toLowerCase().replace('_', '-');
      const isPt = lang === 'pt-br' || lang.startsWith('pt-br-') || lang === 'pt';
      if (!isPt) return false;
      const lower = v.name.toLowerCase();
      return !EXCLUDED_MALE_PATTERNS.some((m) => lower.includes(m));
    });
    for (const pref of PREFERRED_FEMALE_VOICES) {
      const hit = females.find((v) => v.name.toLowerCase().includes(pref));
      if (hit) {
        lockedFemaleVoice = hit;
        return hit;
      }
    }
    lockedFemaleVoice = females[0] || null;
    return lockedFemaleVoice;
  };

  if (window.speechSynthesis.getVoices().length > 0) return pick();

  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', done);
      resolve(pick());
    };
    window.speechSynthesis.addEventListener('voiceschanged', done);
    window.setTimeout(done, 500);
  });
}

async function speakFallbackQueued160(
  cleanText: string,
  token: number,
  onStart?: () => void
): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const voice = await ensureLockedFemalePtBrVoice();
  if (token !== playbackToken) return;

  const chunks = chunkText(cleanText, MAX_LOCAL_CHUNK);
  let started = false;

  for (const chunk of chunks) {
    if (token !== playbackToken) break;
    await new Promise<void>((resolve) => {
      if (token !== playbackToken) {
        resolve();
        return;
      }
      const utter = new SpeechSynthesisUtterance(chunk);
      utter.lang = 'pt-BR';
      utter.rate = 1.03;
      utter.pitch = 1.02;
      if (voice) utter.voice = voice;

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      utter.onstart = () => {
        if (!started) {
          started = true;
          onStart?.();
        }
      };
      utter.onend = done;
      utter.onerror = done;
      window.speechSynthesis.speak(utter);
    });
  }
}

/**
 * Reproduz a voz neural da Meridian via Puter.js (Camila ou Vitória, blocos ≤400 chars em sequência),
 * com fallback discreto para speechSynthesis (blocos ≤160 chars) caso offline.
 */
export async function speakMeridianNeural(
  rawText: string,
  _unusedKey?: string,
  overrideOrOptions?: MeridianVoiceMode | MeridianSpeakOptions
): Promise<MeridianSpeakResult> {
  const opts: MeridianSpeakOptions =
    typeof overrideOrOptions === 'string'
      ? { overrideMode: overrideOrOptions }
      : overrideOrOptions || {};

  const finish = (res: MeridianSpeakResult): MeridianSpeakResult => {
    opts.onProgress?.('');
    opts.onAudioEnd?.();
    return res;
  };

  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) return finish({ usedNeural: false });

  stopMeridianVoice();
  const token = playbackToken;
  const voice: MeridianVoiceMode = opts.overrideMode ?? getSavedNeuralVoiceMode();

  try {
    const puterAi = await ensurePuterLoaded();
    if (token !== playbackToken) return finish({ usedNeural: false });

    if (puterAi?.txt2speech) {
      const blocks = chunkText(clean, MAX_PUTER_CHUNK);
      let firstStarted = false;

      for (const block of blocks) {
        if (token !== playbackToken) return finish({ usedNeural: false });
        const audio = await puterAi.txt2speech(block, {
          language: 'pt-BR',
          voice,
          engine: 'neural',
        });
        if (token !== playbackToken) {
          try {
            audio.pause();
          } catch {
            // ignora
          }
          return finish({ usedNeural: false });
        }
        const ok = await playPuterAudioElement(audio, token, () => {
          if (!firstStarted) {
            firstStarted = true;
            opts.onAudioStart?.();
          }
        });
        if (!ok) throw new Error('Falha ao reproduzir áudio Puter.js');
      }

      return finish({ usedNeural: true });
    }
  } catch {
    // Cai silenciosamente para o fallback local fatiado ≤160 chars caso offline ou erro no Puter
  }

  if (token !== playbackToken) return finish({ usedNeural: false });
  await speakFallbackQueued160(clean, token, opts.onAudioStart);
  return finish({ usedNeural: false });
}
