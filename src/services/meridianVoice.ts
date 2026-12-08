/**
 * Motor de Voz Automático da Meridian (Zero-Config, Livre de CORS, Custo R$ 0,00)
 *
 * Cascata inteligente em 3 camadas:
 * 1) Google Cloud TTS (pt-BR-Chirp3-HD-Aoede → pt-BR-Neural2-C) reutilizando automaticamente
 *    a própria chave AIza... já salva em Inteligência Meridian (API Gemini).
 * 2) Motor Neural Local Livre de CORS e Sem Chave (kokoro-js, voz feminina brasileira pf_dora)
 *    executado client-side no navegador com cache persistente no IndexedDB.
 * 3) Último recurso local (offline): window.speechSynthesis com voz feminina pt-BR travada
 *    globalmente e fatiamento obrigatório ≤160 caracteres em fila sequencial (aguardando onend).
 */
import { openDB, type IDBPDatabase } from 'idb';

export type MeridianVoiceMode = 'auto' | 'google-aoede' | 'dora-neural';

export interface MeridianSpeakResult {
  usedNeural: boolean;
  fallbackReason?: string;
}

export interface MeridianSpeakOptions {
  overrideMode?: MeridianVoiceMode;
  onAudioStart?: () => void;
  onAudioEnd?: () => void;
}

const VOICE_MODE_KEY = 'meridian_cc_neural_voice_mode_v3';
const VOICE_CACHE_DB = 'MeridianVoiceCacheV4';
const VOICE_CACHE_STORE = 'voice_cache_audio';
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

let sharedAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let silentUnlockUrl: string | null = null;
let playbackToken = 0;
let lockedFemaleVoice: SpeechSynthesisVoice | null = null;
let voiceCacheDbPromise: Promise<IDBPDatabase> | null = null;
let kokoroInstancePromise: Promise<{
  generate: (text: string, opts: { voice: string }) => Promise<{ toBlob: () => Blob }>;
} | null> | null = null;

function getVoiceCacheDb(): Promise<IDBPDatabase> {
  if (!voiceCacheDbPromise) {
    voiceCacheDbPromise = openDB(VOICE_CACHE_DB, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(VOICE_CACHE_STORE)) {
          db.createObjectStore(VOICE_CACHE_STORE);
        }
      },
    });
  }
  return voiceCacheDbPromise;
}

async function getCachedAudio(key: string): Promise<Blob | null> {
  try {
    const db = await getVoiceCacheDb();
    const row = (await db.get(VOICE_CACHE_STORE, key)) as { buf: ArrayBuffer; mime: string } | undefined;
    if (row?.buf && row.buf.byteLength > 128) {
      return new Blob([row.buf], { type: row.mime || 'audio/mpeg' });
    }
  } catch {
    // ignora
  }
  return null;
}

async function putCachedAudio(key: string, blob: Blob): Promise<void> {
  try {
    const db = await getVoiceCacheDb();
    const buf = await blob.arrayBuffer();
    await db.put(VOICE_CACHE_STORE, { buf, mime: blob.type || 'audio/mpeg' }, key);
  } catch {
    // ignora
  }
}

function getSilentWavUrl(): string {
  if (silentUnlockUrl) return silentUnlockUrl;
  const samples = new Uint8Array(800);
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const ws = (o: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i));
  };
  ws(0, 'RIFF');
  v.setUint32(4, 36 + samples.byteLength, true);
  ws(8, 'WAVE');
  ws(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ws(36, 'data');
  v.setUint32(40, samples.byteLength, true);
  silentUnlockUrl = URL.createObjectURL(new Blob([header, samples], { type: 'audio/wav' }));
  return silentUnlockUrl;
}

export function getSavedNeuralVoiceMode(): MeridianVoiceMode {
  try {
    const val = localStorage.getItem(VOICE_MODE_KEY);
    if (val === 'auto' || val === 'google-aoede' || val === 'dora-neural') return val;
  } catch {
    // ignora
  }
  return 'auto';
}

export function saveNeuralVoiceMode(mode: MeridianVoiceMode): void {
  try {
    localStorage.setItem(VOICE_MODE_KEY, mode);
  } catch {
    // ignora
  }
}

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

export function unlockMeridianAudio(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!sharedAudioEl) {
      sharedAudioEl = new Audio();
      sharedAudioEl.preload = 'auto';
    }
    sharedAudioEl.muted = false;
    sharedAudioEl.volume = 1;
    sharedAudioEl.src = getSilentWavUrl();
    void sharedAudioEl.play().catch(() => {});
  } catch {
    // ignora
  }
}

export function stopMeridianVoice(): void {
  playbackToken += 1;
  if (sharedAudioEl) {
    try {
      sharedAudioEl.onplaying = null;
      sharedAudioEl.onended = null;
      sharedAudioEl.onerror = null;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // ignora
    }
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // ignora
    }
    activeAudioUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignora
    }
  }
}

function playAudioBlob(blob: Blob, token: number, onStart?: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    if (token !== playbackToken) {
      resolve(false);
      return;
    }
    if (activeAudioUrl) {
      try {
        URL.revokeObjectURL(activeAudioUrl);
      } catch {
        // ignora
      }
      activeAudioUrl = null;
    }
    const url = URL.createObjectURL(blob);
    activeAudioUrl = url;
    const audio = sharedAudioEl || new Audio();
    sharedAudioEl = audio;
    audio.src = url;
    audio.muted = false;
    audio.volume = 1;

    let started = false;
    const triggerStart = () => {
      if (!started) {
        started = true;
        onStart?.();
      }
    };

    const cleanup = (ok: boolean) => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
      audio.onplaying = null;
      audio.onended = null;
      audio.onerror = null;
      resolve(ok);
    };

    audio.onplaying = triggerStart;
    audio.onended = () => {
      triggerStart();
      cleanup(true);
    };
    audio.onerror = () => {
      triggerStart();
      cleanup(false);
    };

    void audio.play().catch(() => {
      triggerStart();
      cleanup(false);
    });
  });
}

/**
 * Tentativa 1: Google Cloud Text-to-Speech (pt-BR-Chirp3-HD-Aoede → pt-BR-Neural2-C)
 * reutilizando automaticamente a chave AIza... já salva no app.
 */
async function tryGoogleCloudTts(cleanText: string, apiKey: string): Promise<Blob | null> {
  const cleanKey = (apiKey || '').replace(/[\s\r\n"']/g, '').trim();
  if (!cleanKey) return null;

  const cacheKey = `gcp-aoede::${cleanText}`;
  const cached = await getCachedAudio(cacheKey);
  if (cached) return cached;

  for (const voiceName of ['pt-BR-Chirp3-HD-Aoede', 'pt-BR-Neural2-C']) {
    try {
      const controller = new AbortController();
      const t = window.setTimeout(() => controller.abort(), 5000);
      const res = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(cleanKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          signal: controller.signal,
          body: JSON.stringify({
            input: { text: cleanText },
            voice: { languageCode: 'pt-BR', name: voiceName },
            audioConfig: { audioEncoding: 'MP3', speakingRate: 1.02 },
          }),
        }
      );
      window.clearTimeout(t);

      if (!res.ok) continue;
      const json = (await res.json()) as { audioContent?: string };
      if (!json.audioContent) continue;

      const binary = atob(json.audioContent);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/mpeg' });
      void putCachedAudio(cacheKey, blob);
      return blob;
    } catch {
      // passa para a próxima voz / camada
    }
  }
  return null;
}

/**
 * Tentativa 2 (Zero-Config / Sem chave / Livre de CORS):
 * kokoro-js client-side com voz feminina brasileira neural (pf_dora).
 */
async function tryKokoroDora(cleanText: string): Promise<Blob | null> {
  const cacheKey = `kokoro-dora::${cleanText}`;
  const cached = await getCachedAudio(cacheKey);
  if (cached) return cached;

  try {
    if (!kokoroInstancePromise) {
      kokoroInstancePromise = import('kokoro-js')
        .then(async (mod) => {
          const tts = await mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
            dtype: 'q8',
          });
          return tts as unknown as {
            generate: (text: string, opts: { voice: string }) => Promise<{ toBlob: () => Blob }>;
          };
        })
        .catch(() => null);
    }
    const tts = await kokoroInstancePromise;
    if (!tts) return null;
    const audio = await tts.generate(cleanText, { voice: 'pf_dora' });
    const blob = audio.toBlob();
    void putCachedAudio(cacheKey, blob);
    return blob;
  } catch {
    return null;
  }
}

/**
 * Tentativa 3 (Último recurso local):
 * window.speechSynthesis com voz feminina pt-BR travada globalmente e fila sequencial ≤160 chars.
 */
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

function chunkTo160(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= MAX_LOCAL_CHUNK) return [clean];

  const chunks: string[] = [];
  let rem = clean;
  while (rem.length > MAX_LOCAL_CHUNK) {
    const slice = rem.slice(0, MAX_LOCAL_CHUNK);
    let idx = -1;
    for (let i = slice.length - 1; i >= 24; i -= 1) {
      const c = slice[i];
      if ((c === '.' || c === '!' || c === '?' || c === ';') && (i === slice.length - 1 || slice[i + 1] === ' ')) {
        idx = i + 1;
        break;
      }
    }
    if (idx === -1) {
      const sp = slice.lastIndexOf(' ');
      idx = sp > 20 ? sp : MAX_LOCAL_CHUNK;
    }
    chunks.push(rem.slice(0, idx).trim());
    rem = rem.slice(idx).trim();
  }
  if (rem) chunks.push(rem);
  return chunks.filter(Boolean);
}

async function speakLocalQueued160(
  cleanText: string,
  token: number,
  onStart?: () => void
): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const voice = await ensureLockedFemalePtBrVoice();
  if (token !== playbackToken) return;

  const chunks = chunkTo160(cleanText);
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
 * Executa a cascata automática de voz da Meridian (zero CORS, zero chave extra):
 * 1) Google Cloud TTS (Aoede HD / Neural2-C) usando a chave Gemini existente
 * 2) Kokoro-js Neural client-side (pf_dora — sem chave, sem CORS)
 * 3) Fila local blindada ≤160 chars com voz feminina pt-BR travada
 */
export async function speakMeridianNeural(
  rawText: string,
  geminiApiKey?: string,
  overrideOrOptions?: MeridianVoiceMode | MeridianSpeakOptions
): Promise<MeridianSpeakResult> {
  const opts: MeridianSpeakOptions =
    typeof overrideOrOptions === 'string'
      ? { overrideMode: overrideOrOptions }
      : overrideOrOptions || {};

  const finish = (res: MeridianSpeakResult): MeridianSpeakResult => {
    opts.onAudioEnd?.();
    return res;
  };

  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) return finish({ usedNeural: false });

  stopMeridianVoice();
  const token = playbackToken;
  const mode: MeridianVoiceMode = opts.overrideMode ?? getSavedNeuralVoiceMode();

  // Tentativa 1: Google Cloud TTS (reaproveita a chave Gemini AIza... já salva)
  if (mode === 'auto' || mode === 'google-aoede') {
    const gBlob = await tryGoogleCloudTts(clean, geminiApiKey || '');
    if (token !== playbackToken) return finish({ usedNeural: false });
    if (gBlob) {
      const ok = await playAudioBlob(gBlob, token, opts.onAudioStart);
      return finish({ usedNeural: ok });
    }
  }

  // Tentativa 2: Kokoro-js Neural client-side (pf_dora — zero CORS, sem chave)
  const doraBlob = await tryKokoroDora(clean);
  if (token !== playbackToken) return finish({ usedNeural: false });
  if (doraBlob) {
    const ok = await playAudioBlob(doraBlob, token, opts.onAudioStart);
    return finish({ usedNeural: ok });
  }

  // Tentativa 3: Último recurso local (voz feminina travada + fila sequencial ≤160 chars)
  await speakLocalQueued160(clean, token, opts.onAudioStart);
  return finish({ usedNeural: false });
}
