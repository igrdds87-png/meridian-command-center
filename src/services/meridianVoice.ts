/**
 * Motor de Voz Neural Humana da Meridian (Gemini 2.5 Flash Preview TTS — custo R$ 0,00)
 * - Sincronia exata texto-voz via callback onAudioStart (disparado em audio.onplaying / utter.onstart)
 * - Pipeline paralelo por primeira sentença (fatiamento por ., !, ?)
 * - Cache local em IndexedDB (voice_cache) para frases repetidas
 * - Player HTMLAudioElement + AudioContext persistentes pré-aquecidos no clique/toque
 */
import { openDB, type IDBPDatabase } from 'idb';
import { sanitizeGeminiApiKey } from './meridianAiService';
import { sanitizeTextForSpeech, selectFemalePtBrVoice } from './meridianVoiceService';

export type MeridianVoiceMode = 'Aoede' | 'Kore' | 'Leda' | 'offline';

export interface MeridianSpeakResult {
  usedNeural: boolean;
  fallbackReason?: string;
}

export interface MeridianSpeakOptions {
  overrideMode?: MeridianVoiceMode;
  onAudioStart?: () => void;
}

const VOICE_MODE_KEY = 'meridian_cc_neural_voice_mode_v1';
const VOICE_CACHE_DB = 'MeridianVoiceCache';
const VOICE_CACHE_STORE = 'voice_cache';
const GEMINI_TTS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';

let sharedAudioEl: HTMLAudioElement | null = null;
let sharedAudioCtx: AudioContext | null = null;
let activeAudioUrl: string | null = null;
let silentUnlockUrl: string | null = null;
let speechCancelToken = 0;
let voiceCacheDbPromise: Promise<IDBPDatabase> | null = null;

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

async function getCachedWav(key: string): Promise<Blob | null> {
  try {
    const db = await getVoiceCacheDb();
    const buf = (await db.get(VOICE_CACHE_STORE, key)) as ArrayBuffer | undefined;
    if (buf && buf.byteLength > 44) {
      return new Blob([buf], { type: 'audio/wav' });
    }
  } catch {
    // ignora
  }
  return null;
}

async function putCachedWav(key: string, blob: Blob): Promise<void> {
  try {
    const db = await getVoiceCacheDb();
    const buf = await blob.arrayBuffer();
    await db.put(VOICE_CACHE_STORE, buf, key);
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
    if (val === 'Aoede' || val === 'Kore' || val === 'Leda' || val === 'offline') return val;
  } catch {
    // ignora
  }
  return 'Aoede';
}

export function saveNeuralVoiceMode(mode: MeridianVoiceMode): void {
  try {
    localStorage.setItem(VOICE_MODE_KEY, mode);
  } catch {
    // ignora
  }
}

/**
 * Pré-aquecimento persistente de HTMLAudioElement + AudioContext dentro do gesto síncrono do usuário
 * (Chrome desktop e Android Chrome).
 */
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

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtx();
      }
      if (sharedAudioCtx.state === 'suspended') {
        void sharedAudioCtx.resume().catch(() => {});
      }
    }
  } catch {
    // ignora
  }
}

export function stopMeridianVoice(): void {
  speechCancelToken += 1;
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

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function pcmToWavBlob(base64Pcm: string, sampleRate = 24000): Blob {
  const pcmBytes = base64ToUint8Array(base64Pcm);
  const numChannels = 1;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const byteRate = sampleRate * numChannels * 2;
  const blockAlign = numChannels * 2;
  const dataSize = pcmBytes.byteLength;

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  return new Blob([header, pcmBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}

function splitIntoSentences(cleanText: string): string[] {
  const parts = cleanText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [cleanText];
}

function speakOfflineBySentences(
  sentences: string[],
  token: number,
  notifyStart: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifyStart();
    return;
  }

  const voice = selectFemalePtBrVoice();
  let idx = 0;
  let started = false;

  const speakNext = () => {
    if (token !== speechCancelToken || idx >= sentences.length) return;
    const utter = new SpeechSynthesisUtterance(sentences[idx]);
    utter.lang = 'pt-BR';
    utter.rate = 1.04;
    utter.pitch = 1.02;
    if (voice) utter.voice = voice;
    utter.onstart = () => {
      if (!started) {
        started = true;
        notifyStart();
      }
    };
    utter.onerror = () => {
      if (!started) {
        started = true;
        notifyStart();
      }
    };
    utter.onend = () => {
      idx += 1;
      if (token === speechCancelToken && idx < sentences.length) {
        window.setTimeout(speakNext, 120);
      }
    };
    window.speechSynthesis.speak(utter);
  };

  // Garantia contra travamento caso onstart não dispare em algum navegador
  window.setTimeout(() => {
    if (!started && token === speechCancelToken) {
      started = true;
      notifyStart();
    }
  }, 500);

  speakNext();
}

async function fetchSentenceWav(
  sentence: string,
  mode: Exclude<MeridianVoiceMode, 'offline'>,
  cleanKey: string
): Promise<{ blob: Blob | null; errorDetail?: string }> {
  const cacheKey = `${mode}::${sentence}`;
  const cached = await getCachedWav(cacheKey);
  if (cached) return { blob: cached };

  try {
    const res = await fetch(`${GEMINI_TTS_ENDPOINT}?key=${encodeURIComponent(cleanKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Leia o texto a seguir em português do Brasil com entonação feminina natural, humana, calma e fluidez conversacional: ${sentence}`,
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: mode,
              },
            },
          },
        },
      }),
    });

    if (!res.ok) {
      const rawBody = await res.text().catch(() => '');
      let detail = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(rawBody) as {
          error?: { status?: string; message?: string };
        };
        if (parsed?.error?.status || parsed?.error?.message) {
          detail = `HTTP ${res.status} (${[parsed.error.status, parsed.error.message]
            .filter(Boolean)
            .join(' — ')
            .slice(0, 140)})`;
        }
      } catch {
        // mantém status
      }
      return { blob: null, errorDetail: detail };
    }

    const json = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    };

    const inline = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!inline?.data) {
      return { blob: null, errorDetail: 'API TTS não retornou áudio' };
    }

    const mime = (inline.mimeType || '').toLowerCase();
    let audioBlob: Blob;
    if (mime.includes('pcm') || mime.includes('l16') || !mime) {
      const rateMatch = mime.match(/rate=(\d+)/);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      audioBlob = pcmToWavBlob(inline.data, sampleRate);
    } else {
      const bytes = base64ToUint8Array(inline.data);
      audioBlob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
    }

    void putCachedWav(cacheKey, audioBlob);
    return { blob: audioBlob };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { blob: null, errorDetail: msg };
  }
}

function playWavBlob(
  blob: Blob,
  token: number,
  onPlaying?: () => void
): Promise<boolean> {
  return new Promise((resolve) => {
    if (token !== speechCancelToken) {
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

    let firedStart = false;
    const triggerStart = () => {
      if (!firedStart) {
        firedStart = true;
        onPlaying?.();
      }
    };

    const finish = (ok: boolean) => {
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

/**
 * Sintetiza e reproduz a fala da Inteligência Meridian com pipeline paralelo por primeira sentença
 * e sincronia exata texto-voz via options.onAudioStart.
 */
export async function speakMeridianNeural(
  rawText: string,
  apiKey?: string,
  overrideOrOptions?: MeridianVoiceMode | MeridianSpeakOptions
): Promise<MeridianSpeakResult> {
  const opts: MeridianSpeakOptions =
    typeof overrideOrOptions === 'string'
      ? { overrideMode: overrideOrOptions }
      : overrideOrOptions || {};

  let notified = false;
  const notifyStart = () => {
    if (!notified) {
      notified = true;
      opts.onAudioStart?.();
    }
  };

  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) {
    notifyStart();
    return { usedNeural: false };
  }

  stopMeridianVoice();
  const token = speechCancelToken;
  const mode = opts.overrideMode ?? getSavedNeuralVoiceMode();
  const cleanKey = sanitizeGeminiApiKey(apiKey || '');
  const sentences = splitIntoSentences(clean);

  if (mode === 'offline') {
    speakOfflineBySentences(sentences, token, notifyStart);
    return { usedNeural: false };
  }

  if (!cleanKey) {
    speakOfflineBySentences(sentences, token, notifyStart);
    return {
      usedNeural: false,
      fallbackReason: 'Chave da API Gemini não configurada (usando voz local offline).',
    };
  }

  // Dispara a síntese da 1ª frase e pré-carrega as frases seguintes em paralelo
  const pendingFetches = sentences.map((s) => fetchSentenceWav(s, mode, cleanKey));

  const firstResult = await pendingFetches[0];
  if (token !== speechCancelToken) {
    notifyStart();
    return { usedNeural: false };
  }

  if (!firstResult.blob) {
    speakOfflineBySentences(sentences, token, notifyStart);
    return {
      usedNeural: false,
      fallbackReason: `Voz neural indisponível (${firstResult.errorDetail || 'erro'}). Usando voz local offline.`,
    };
  }

  // Toca a 1ª frase e dispara onAudioStart no instante exato em que o áudio começa (onplaying)
  const playedFirst = await playWavBlob(firstResult.blob, token, notifyStart);
  notifyStart();

  if (!playedFirst || token !== speechCancelToken) {
    return { usedNeural: playedFirst };
  }

  // Encadeia as frases seguintes já pré-carregadas em paralelo, sem pausas
  for (let i = 1; i < pendingFetches.length; i += 1) {
    if (token !== speechCancelToken) break;
    const nextRes = await pendingFetches[i];
    if (token !== speechCancelToken) break;
    if (nextRes.blob) {
      await playWavBlob(nextRes.blob, token);
    }
  }

  return { usedNeural: true };
}
