/**
 * Motor de Voz Neural Humana da Meridian (custo R$ 0,00)
 * - Leitura COMPLETA sem cortes: 1 chamada única ao Gemini TTS (Aoede/Kore/Leda) com o texto integral limpo
 * - Fallback neural local ilimitado via kokoro-js (pf_dora)
 * - Fallback Web Speech API blindado: trava 1 única SpeechSynthesisVoice feminina pt-BR globalmente
 *   (após onvoiceschanged) e reproduz em fila sequencial assíncrona de blocos ≤180 caracteres
 *   aguardando onend (contornando o bug de corte de 15s do Chromium e impedindo troca de voz).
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
  onAudioEnd?: () => void;
}

const VOICE_MODE_KEY = 'meridian_cc_neural_voice_mode_v1';
const VOICE_CACHE_DB = 'MeridianVoiceCache';
const VOICE_CACHE_STORE = 'voice_cache';
const WEB_SPEECH_MAX_CHUNK = 180;
const GEMINI_TTS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';

let sharedAudioEl: HTMLAudioElement | null = null;
let sharedAudioCtx: AudioContext | null = null;
let activeAudioUrl: string | null = null;
let silentUnlockUrl: string | null = null;
let speechCancelToken = 0;
let lockedFemalePtBrVoice: SpeechSynthesisVoice | null = null;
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

/**
 * Cancela imediatamente qualquer áudio neural ou fila do speechSynthesis.
 */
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

  for (let i = 0; i < 4; i += 1) view.setUint8(i, 'RIFF'.charCodeAt(i));
  view.setUint32(4, 36 + dataSize, true);
  for (let i = 0; i < 4; i += 1) view.setUint8(8 + i, 'WAVE'.charCodeAt(i));
  for (let i = 0; i < 4; i += 1) view.setUint8(12 + i, 'fmt '.charCodeAt(i));
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  for (let i = 0; i < 4; i += 1) view.setUint8(36 + i, 'data'.charCodeAt(i));
  view.setUint32(40, dataSize, true);

  return new Blob([header, pcmBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}

/**
 * Aguarda onvoiceschanged uma única vez e trava a instância da voz feminina pt-BR em variável global
 * para jamais trocar de voz no meio da resposta.
 */
async function ensureLockedFemaleVoice(): Promise<SpeechSynthesisVoice | null> {
  if (lockedFemalePtBrVoice) return lockedFemalePtBrVoice;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;

  const pick = () => {
    const chosen = selectFemalePtBrVoice();
    if (chosen) lockedFemalePtBrVoice = chosen;
    return lockedFemalePtBrVoice;
  };

  if (window.speechSynthesis.getVoices().length > 0) {
    return pick();
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', finish);
      resolve(pick());
    };
    window.speechSynthesis.addEventListener('voiceschanged', finish);
    window.setTimeout(finish, 600);
  });
}

/**
 * Divide o texto completo em trechos de no máximo 180 caracteres, quebrando sempre
 * na pontuação final (. ! ? ;) ou no último espaço antes do limite (evita o corte de 15s do Chromium).
 */
export function chunkTextForSpeech(text: string, maxLen = WEB_SPEECH_MAX_CHUNK): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  let remaining = clean;

  while (remaining.length > maxLen) {
    const slice = remaining.slice(0, maxLen);
    // Prioriza quebra na última pontuação final (. ! ? ;)
    let splitIdx = -1;
    for (let i = slice.length - 1; i >= 30; i -= 1) {
      const ch = slice[i];
      if ((ch === '.' || ch === '!' || ch === '?' || ch === ';') && (i === slice.length - 1 || slice[i + 1] === ' ')) {
        splitIdx = i + 1;
        break;
      }
    }
    if (splitIdx === -1) {
      const lastSpace = slice.lastIndexOf(' ');
      splitIdx = lastSpace > 20 ? lastSpace : maxLen;
    }
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks.filter(Boolean);
}

/**
 * Fila sequencial assíncrona blindada sobre window.speechSynthesis:
 * - Usa a mesma instância lockedFemalePtBrVoice em todos os blocos
 * - Aguarda onend em cada bloco (≤180 chars) antes de iniciar o próximo
 */
async function speakWebSpeechQueued(
  cleanText: string,
  token: number,
  notifyStart: () => void
): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifyStart();
    return;
  }

  const voice = await ensureLockedFemaleVoice();
  if (token !== speechCancelToken) {
    notifyStart();
    return;
  }

  const chunks = chunkTextForSpeech(cleanText, WEB_SPEECH_MAX_CHUNK);
  if (chunks.length === 0) {
    notifyStart();
    return;
  }

  let started = false;
  const triggerStart = () => {
    if (!started) {
      started = true;
      notifyStart();
    }
  };

  for (const chunk of chunks) {
    if (token !== speechCancelToken) break;

    await new Promise<void>((resolve) => {
      if (token !== speechCancelToken) {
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
        triggerStart();
      };
      utter.onend = () => {
        triggerStart();
        done();
      };
      utter.onerror = () => {
        triggerStart();
        done();
      };

      // Segurança caso o navegador não dispare onstart no 1º bloco
      if (!started) {
        window.setTimeout(() => {
          if (token === speechCancelToken) triggerStart();
        }, 450);
      }

      window.speechSynthesis.speak(utter);
    });
  }

  triggerStart();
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

async function fetchFullGeminiWav(
  fullText: string,
  mode: 'Aoede' | 'Kore' | 'Leda',
  cleanKey: string
): Promise<{ blob: Blob | null; status?: number; errorDetail?: string }> {
  const cacheKey = `${mode}::${fullText}`;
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
                text: `Leia integralmente o texto a seguir em português do Brasil com entonação feminina natural, humana, calma e fluidez conversacional, sem omitir nem cortar o final: ${fullText}`,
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

/**
 * Reproduz a resposta COMPLETA da Meridian sem cortes e sem troca de voz no meio:
 * 1) Gemini Native Audio TTS (1 chamada integral com Aoede/Kore/Leda)
 * 2) Kokoro-js local neural (pf_dora)
 * 3) Web Speech API blindada com voz feminina travada e fila sequencial ≤180 chars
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

  const finishWrapper = (res: MeridianSpeakResult): MeridianSpeakResult => {
    notifyStart();
    opts.onAudioEnd?.();
    return res;
  };

  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) {
    return finishWrapper({ usedNeural: false });
  }

  stopMeridianVoice();
  const token = speechCancelToken;
  const mode = opts.overrideMode ?? getSavedNeuralVoiceMode();
  const cleanKey = sanitizeGeminiApiKey(apiKey || '');

  // 1. Modo offline explícito (Web Speech API blindada com voz travada + fila ≤180 chars)
  if (mode === 'offline') {
    await speakWebSpeechQueued(clean, token, notifyStart);
    return finishWrapper({ usedNeural: false });
  }

  // 2. Voz Neural Offline Dora (kokoro-js pf_dora)
  if (mode === 'Dora') {
    const doraBlob = await synthesizeWithKokoroDora(clean);
    if (token !== speechCancelToken) return finishWrapper({ usedNeural: false });
    if (doraBlob) {
      const played = await playWavBlob(doraBlob, token, notifyStart);
      return finishWrapper({ usedNeural: played });
    }
    await speakWebSpeechQueued(clean, token, notifyStart);
    return finishWrapper({ usedNeural: false });
  }

  // 3. Gemini TTS integral (1 chamada única com texto completo, zero cortes)
  let geminiError: string | undefined;
  if (cleanKey) {
    const res = await fetchFullGeminiWav(clean, mode, cleanKey);
    if (token !== speechCancelToken) return finishWrapper({ usedNeural: false });
    if (res.blob) {
      const played = await playWavBlob(res.blob, token, notifyStart);
      return finishWrapper({ usedNeural: played });
    }
    geminiError = res.status === 429 ? undefined : res.errorDetail;
  }

  // 4. Fallback neural local ilimitado (kokoro-js pf_dora)
  const doraBlob = await synthesizeWithKokoroDora(clean);
  if (token !== speechCancelToken) return finishWrapper({ usedNeural: false });
  if (doraBlob) {
    const played = await playWavBlob(doraBlob, token, notifyStart);
    return finishWrapper({ usedNeural: played });
  }

  // 5. Fallback Web Speech API blindado (voz feminina travada + fila ≤180 chars)
  await speakWebSpeechQueued(clean, token, notifyStart);
  return finishWrapper({
    usedNeural: false,
    fallbackReason: geminiError ? `Voz neural indisponível (${geminiError}).` : undefined,
  });
}
