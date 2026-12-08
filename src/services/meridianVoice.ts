/**
 * Motor de Voz Neural Humana da Meridian (custo R$ 0,00)
 * - 1 chamada única por turno ao gemini-2.5-flash-preview-tts (texto resumido até 280 chars) para evitar HTTP 429
 * - Fallback neural local ilimitado via kokoro-js (voz brasileira feminina pf_dora) sem cota de API
 * - Cache persistente em IndexedDB (voice_cache) + sincronia exata texto-voz (onAudioStart)
 */
import { openDB, type IDBPDatabase } from 'idb';
import { sanitizeGeminiApiKey } from './meridianAiService';
import { sanitizeTextForSpeech, selectFemalePtBrVoice } from './meridianVoiceService';

export type MeridianVoiceMode = 'Aoede' | 'Kore' | 'Leda' | 'Dora' | 'offline';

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
const MAX_SPEECH_CHARS = 280;
const GEMINI_TTS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';

let sharedAudioEl: HTMLAudioElement | null = null;
let sharedAudioCtx: AudioContext | null = null;
let activeAudioUrl: string | null = null;
let silentUnlockUrl: string | null = null;
let speechCancelToken = 0;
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
    if (val === 'Aoede' || val === 'Kore' || val === 'Leda' || val === 'Dora' || val === 'offline') {
      return val;
    }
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
    for (let i = 0; i < s.length; i += 1) vSet(view, offset + i, s.charCodeAt(i));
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

function vSet(view: DataView, offset: number, val: number): void {
  view.setUint8(offset, val);
}

/**
 * Resume o texto limpo para até 280 caracteres respeitando pontuação/palavras (1 chamada única de TTS).
 */
function summarizeForSpeech(cleanText: string, maxLen = MAX_SPEECH_CHARS): string {
  if (cleanText.length <= maxLen) return cleanText;
  const slice = cleanText.slice(0, maxLen);
  const lastPunct = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastPunct >= 80) {
    return slice.slice(0, lastPunct + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim();
}

async function synthesizeWithKokoroDora(speechText: string): Promise<Blob | null> {
  const cacheKey = `kokoro-pf_dora::${speechText}`;
  const cached = await getCachedWav(cacheKey);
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
    const audio = await tts.generate(speechText, { voice: 'pf_dora' });
    const blob = audio.toBlob();
    void putCachedWav(cacheKey, blob);
    return blob;
  } catch {
    return null;
  }
}

async function fetchSingleGeminiWav(
  speechText: string,
  mode: 'Aoede' | 'Kore' | 'Leda',
  cleanKey: string
): Promise<{ blob: Blob | null; status?: number; errorDetail?: string }> {
  const cacheKey = `${mode}::${speechText}`;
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
                text: `Leia o texto a seguir em português do Brasil com entonação feminina natural, humana, calma e fluidez conversacional: ${speechText}`,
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
      return { blob: null, status: res.status, errorDetail: `HTTP ${res.status}` };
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
      return { blob: null, errorDetail: 'API TTS sem áudio' };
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

function playWavBlob(blob: Blob, token: number, onPlaying?: () => void): Promise<boolean> {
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

function speakOfflineSystem(speechText: string, token: number, notifyStart: () => void): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifyStart();
    return;
  }
  const voice = selectFemalePtBrVoice();
  const utter = new SpeechSynthesisUtterance(speechText);
  utter.lang = 'pt-BR';
  utter.rate = 1.04;
  utter.pitch = 1.02;
  if (voice) utter.voice = voice;
  let started = false;
  const done = () => {
    if (!started) {
      started = true;
      notifyStart();
    }
  };
  utter.onstart = done;
  utter.onerror = done;
  window.setTimeout(() => {
    if (token === speechCancelToken) done();
  }, 450);
  window.speechSynthesis.speak(utter);
}

/**
 * Sintetiza e reproduz a fala com no máximo 1 chamada única ao Gemini TTS (≤280 chars),
 * fallback neural local ilimitado via kokoro-js (pf_dora) em caso de 429/offline,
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

  const speechText = summarizeForSpeech(clean, MAX_SPEECH_CHARS);
  stopMeridianVoice();
  const token = speechCancelToken;
  const mode = opts.overrideMode ?? getSavedNeuralVoiceMode();
  const cleanKey = sanitizeGeminiApiKey(apiKey || '');

  // 1. Modo offline explícito do aparelho
  if (mode === 'offline') {
    speakOfflineSystem(speechText, token, notifyStart);
    return { usedNeural: false };
  }

  // 2. Voz Neural Offline Dora (kokoro-js pf_dora) selecionada diretamente
  if (mode === 'Dora') {
    const doraBlob = await synthesizeWithKokoroDora(speechText);
    if (token !== speechCancelToken) {
      notifyStart();
      return { usedNeural: false };
    }
    if (doraBlob) {
      const played = await playWavBlob(doraBlob, token, notifyStart);
      notifyStart();
      return { usedNeural: played };
    }
    speakOfflineSystem(speechText, token, notifyStart);
    return { usedNeural: false };
  }

  // 3. Gemini TTS (1 chamada única, ≤280 chars)
  let geminiError: string | undefined;
  if (cleanKey) {
    const res = await fetchSingleGeminiWav(speechText, mode, cleanKey);
    if (token !== speechCancelToken) {
      notifyStart();
      return { usedNeural: false };
    }
    if (res.blob) {
      const played = await playWavBlob(res.blob, token, notifyStart);
      notifyStart();
      return { usedNeural: played };
    }
    geminiError = res.status === 429 ? undefined : res.errorDetail;
  }

  // 4. Fallback neural local silencioso e ilimitado (kokoro-js pf_dora)
  const doraBlob = await synthesizeWithKokoroDora(speechText);
  if (token !== speechCancelToken) {
    notifyStart();
    return { usedNeural: false };
  }
  if (doraBlob) {
    const played = await playWavBlob(doraBlob, token, notifyStart);
    notifyStart();
    return { usedNeural: played };
  }

  // 5. Último recurso: voz do sistema
  speakOfflineSystem(speechText, token, notifyStart);
  return {
    usedNeural: false,
    fallbackReason: geminiError ? `Voz neural indisponível (${geminiError}).` : undefined,
  };
}
