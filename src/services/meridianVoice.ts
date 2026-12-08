/**
 * Motor de Voz Neural 100% Google Gemini + Web Audio API (AudioContext) — Custo R$ 0,00.
 * Zero uso de síntese nativa do navegador.
 *
 * Arquitetura:
 * 1. Gemini Multimodal Live API (WebSocket) com responseModalities: ["AUDIO"],
 *    outputAudioTranscription e prebuiltVoiceConfig.voiceName = "Aoede" (ou Kore/Leda),
 *    reproduzindo chunks PCM 24 kHz em fila contínua via AudioContext (AudioBufferSourceNode).
 * 2. Caso o WebSocket não esteja disponível para a chave/modelo, utiliza imediatamente
 *    o endpoint oficial Gemini Native Audio (gemini-2.5-flash-preview-tts) com a mesma voz
 *    "Aoede" e reprodução direta no mesmo AudioContext (com cache PCM no IndexedDB).
 */
import { openDB, type IDBPDatabase } from 'idb';
import { sanitizeGeminiApiKey } from './meridianAiService';

export type MeridianVoiceMode = 'Aoede' | 'Kore' | 'Leda';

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
const VOICE_CACHE_STORE = 'voice_cache_pcm';
const DEFAULT_SAMPLE_RATE = 24000;

const GEMINI_LIVE_WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.BidiGenerateContent';
const GEMINI_LIVE_MODEL = 'models/gemini-live-2.5-flash-preview';
const GEMINI_TTS_REST_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';

let sharedAudioCtx: AudioContext | null = null;
let activeSources: AudioBufferSourceNode[] = [];
let activeWs: WebSocket | null = null;
let nextPlayTime = 0;
let playbackToken = 0;
let voiceCacheDbPromise: Promise<IDBPDatabase> | null = null;

function getVoiceCacheDb(): Promise<IDBPDatabase> {
  if (!voiceCacheDbPromise) {
    voiceCacheDbPromise = openDB(VOICE_CACHE_DB, 2, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(VOICE_CACHE_STORE)) {
          db.createObjectStore(VOICE_CACHE_STORE);
        }
      },
    });
  }
  return voiceCacheDbPromise;
}

async function getCachedPcm(key: string): Promise<ArrayBuffer | null> {
  try {
    const db = await getVoiceCacheDb();
    const buf = (await db.get(VOICE_CACHE_STORE, key)) as ArrayBuffer | undefined;
    if (buf && buf.byteLength > 0) return buf;
  } catch {
    // ignora
  }
  return null;
}

async function putCachedPcm(key: string, buf: ArrayBuffer): Promise<void> {
  try {
    const db = await getVoiceCacheDb();
    await db.put(VOICE_CACHE_STORE, buf, key);
  } catch {
    // ignora
  }
}

export function getSavedNeuralVoiceMode(): MeridianVoiceMode {
  try {
    const val = localStorage.getItem(VOICE_MODE_KEY);
    if (val === 'Aoede' || val === 'Kore' || val === 'Leda') return val;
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
 * Remove símbolos de Markdown, URLs, emojis e marcadores de lista para leitura natural em áudio.
 */
export function sanitizeTextForSpeech(raw: string): string {
  return String(raw || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/[*#_~>]/g, ' ')
    .replace(/^\s*[-•–—]\s+/gm, '')
    .replace(/[•▪◦●■□▸►⚡✨📅✅❌🔴🟢🟡]/gu, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Pré-aquece e desbloqueia o AudioContext dentro do gesto síncrono do usuário (PC e Android Chrome).
 */
export function unlockMeridianAudio(): void {
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    // Reproduz 1 sample silencioso para liberar o hardware de áudio no Chrome desktop e mobile
    const silentBuf = ctx.createBuffer(1, 1, DEFAULT_SAMPLE_RATE);
    const src = ctx.createBufferSource();
    src.buffer = silentBuf;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignora
  }
}

/**
 * Interrompe imediatamente qualquer stream WebSocket ativo e todos os nós do AudioContext.
 */
export function stopMeridianVoice(): void {
  playbackToken += 1;
  if (activeWs) {
    try {
      activeWs.onopen = null;
      activeWs.onmessage = null;
      activeWs.onerror = null;
      activeWs.onclose = null;
      activeWs.close();
    } catch {
      // ignora
    }
    activeWs = null;
  }
  for (const src of activeSources) {
    try {
      src.onended = null;
      src.stop();
      src.disconnect();
    } catch {
      // ignora
    }
  }
  activeSources = [];
  nextPlayTime = 0;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function pcm16BytesToAudioBuffer(
  ctx: AudioContext,
  pcmBytes: Uint8Array,
  sampleRate = DEFAULT_SAMPLE_RATE
): AudioBuffer {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  const audioBuffer = ctx.createBuffer(1, Math.max(1, sampleCount), sampleRate);
  const channel = audioBuffer.getChannelData(0);
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    channel[i] = view.getInt16(i * 2, true) / 32768;
  }
  return audioBuffer;
}

/**
 * Agenda um chunk PCM 16-bit no AudioContext sem engasgos, encadeando via nextPlayTime.
 */
function schedulePcmChunk(
  ctx: AudioContext,
  pcmBytes: Uint8Array,
  sampleRate: number,
  token: number,
  onFirstStart: () => void
): AudioBufferSourceNode | null {
  if (token !== playbackToken || pcmBytes.byteLength < 2) return null;
  const audioBuf = pcm16BytesToAudioBuffer(ctx, pcmBytes, sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = audioBuf;
  src.connect(ctx.destination);

  const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTime);
  nextPlayTime = startAt + audioBuf.duration;
  activeSources.push(src);

  src.onended = () => {
    activeSources = activeSources.filter((s) => s !== src);
  };

  src.start(startAt);
  onFirstStart();
  return src;
}

function waitForScheduledAudioToFinish(ctx: AudioContext, token: number): Promise<void> {
  return new Promise((resolve) => {
    const remainingMs = Math.max(0, (nextPlayTime - ctx.currentTime) * 1000);
    if (remainingMs <= 10 || token !== playbackToken) {
      resolve();
      return;
    }
    window.setTimeout(resolve, remainingMs + 40);
  });
}

/**
 * 1) Tenta streaming em tempo real via Gemini Multimodal Live API (WebSocket) com voz "Aoede" (ou Kore/Leda)
 *    e reprodução contínua via AudioContext.
 */
function streamViaGeminiLiveApi(
  cleanText: string,
  voiceName: MeridianVoiceMode,
  cleanKey: string,
  ctx: AudioContext,
  token: number,
  notifyStart: () => void
): Promise<{ ok: boolean; errorDetail?: string }> {
  return new Promise((resolve) => {
    if (typeof WebSocket === 'undefined') {
      resolve({ ok: false, errorDetail: 'WebSocket indisponível' });
      return;
    }

    let settled = false;
    let receivedAnyAudio = false;
    const finish = (ok: boolean, errorDetail?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(connectTimeout);
      if (activeWs === ws) activeWs = null;
      try {
        ws.close();
      } catch {
        // ignora
      }
      resolve({ ok, errorDetail });
    };

    const ws = new WebSocket(`${GEMINI_LIVE_WS_URL}?key=${encodeURIComponent(cleanKey)}`);
    activeWs = ws;

    const connectTimeout = window.setTimeout(() => {
      if (!receivedAnyAudio) {
        finish(false, 'Timeout na Live API WebSocket');
      }
    }, 5500);

    ws.onopen = () => {
      if (token !== playbackToken) {
        finish(false);
        return;
      }
      ws.send(
        JSON.stringify({
          setup: {
            model: GEMINI_LIVE_MODEL,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName,
                  },
                },
              },
            },
            outputAudioTranscription: {},
          },
        })
      );
    };

    ws.onmessage = async (event) => {
      if (token !== playbackToken) {
        finish(false);
        return;
      }
      try {
        const textData =
          typeof event.data === 'string'
            ? event.data
            : event.data instanceof Blob
              ? await event.data.text()
              : '';
        if (!textData) return;

        const msg = JSON.parse(textData) as {
          setupComplete?: Record<string, unknown>;
          serverContent?: {
            turnComplete?: boolean;
            modelTurn?: {
              parts?: Array<{
                inlineData?: { mimeType?: string; data?: string };
              }>;
            };
          };
        };

        if (msg.setupComplete) {
          ws.send(
            JSON.stringify({
              clientContent: {
                turns: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text: `Leia integralmente em português do Brasil com voz feminina natural e expressiva, sem alterar o texto: ${cleanText}`,
                      },
                    ],
                  },
                ],
                turnComplete: true,
              },
            })
          );
          return;
        }

        const parts = msg.serverContent?.modelTurn?.parts || [];
        for (const p of parts) {
          if (p.inlineData?.data) {
            const mime = (p.inlineData.mimeType || '').toLowerCase();
            const rateMatch = mime.match(/rate=(\d+)/);
            const sampleRate = rateMatch ? Number(rateMatch[1]) : DEFAULT_SAMPLE_RATE;
            const pcmBytes = base64ToUint8Array(p.inlineData.data);
            receivedAnyAudio = true;
            window.clearTimeout(connectTimeout);
            schedulePcmChunk(ctx, pcmBytes, sampleRate, token, notifyStart);
          }
        }

        if (msg.serverContent?.turnComplete) {
          await waitForScheduledAudioToFinish(ctx, token);
          finish(receivedAnyAudio);
        }
      } catch {
        // ignora frame malformado
      }
    };

    ws.onerror = () => {
      finish(receivedAnyAudio, 'Falha na conexão WebSocket da Live API');
    };

    ws.onclose = (ev) => {
      finish(receivedAnyAudio, receivedAnyAudio ? undefined : `Live WS fechado (${ev.code})`);
    };
  });
}

/**
 * 2) Geração de áudio neural Gemini via REST (gemini-2.5-flash-preview-tts) com voz "Aoede" (ou Kore/Leda),
 *    cache PCM em IndexedDB e reprodução direta no AudioContext.
 */
async function speakViaGeminiRestAudio(
  cleanText: string,
  voiceName: MeridianVoiceMode,
  cleanKey: string,
  ctx: AudioContext,
  token: number,
  notifyStart: () => void
): Promise<{ ok: boolean; errorDetail?: string }> {
  const cacheKey = `${voiceName}::${cleanText}`;
  const cachedBuf = await getCachedPcm(cacheKey);
  if (cachedBuf && token === playbackToken) {
    schedulePcmChunk(ctx, new Uint8Array(cachedBuf), DEFAULT_SAMPLE_RATE, token, notifyStart);
    await waitForScheduledAudioToFinish(ctx, token);
    return { ok: true };
  }

  try {
    const res = await fetch(`${GEMINI_TTS_REST_URL}?key=${encodeURIComponent(cleanKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Leia integralmente o texto a seguir em português do Brasil com entonação feminina natural, humana, calma e fluidez conversacional, sem omitir o final: ${cleanText}`,
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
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
            .slice(0, 120)})`;
        }
      } catch {
        // mantém status
      }
      return { ok: false, errorDetail: detail };
    }

    if (token !== playbackToken) return { ok: false };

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
      return { ok: false, errorDetail: 'API Gemini não retornou stream de áudio' };
    }

    const mime = (inline.mimeType || '').toLowerCase();
    const rateMatch = mime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : DEFAULT_SAMPLE_RATE;
    const pcmBytes = base64ToUint8Array(inline.data);

    void putCachedPcm(cacheKey, pcmBytes.buffer as ArrayBuffer);
    schedulePcmChunk(ctx, pcmBytes, sampleRate, token, notifyStart);
    await waitForScheduledAudioToFinish(ctx, token);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { ok: false, errorDetail: msg };
  }
}

/**
 * Reproduz a voz feminina neural da Meridian EXCLUSIVAMENTE via API do Google Gemini ("Aoede" por padrão)
 * e Web Audio API (AudioContext), sem qualquer uso de voz robótica do navegador.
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
  const token = playbackToken;
  const voiceName: MeridianVoiceMode = opts.overrideMode ?? getSavedNeuralVoiceMode();
  const cleanKey = sanitizeGeminiApiKey(apiKey || '');

  if (!cleanKey) {
    return finishWrapper({
      usedNeural: false,
      fallbackReason: 'Configure sua chave da API Gemini em Configurações para ouvir a voz neural Aoede.',
    });
  }

  const ctx = ensureAudioContext();
  if (!ctx) {
    return finishWrapper({
      usedNeural: false,
      fallbackReason: 'Web Audio API (AudioContext) indisponível neste navegador.',
    });
  }

  nextPlayTime = ctx.currentTime;

  // 1) Verifica cache PCM instantâneo no IndexedDB
  const cacheKey = `${voiceName}::${clean}`;
  const cachedBuf = await getCachedPcm(cacheKey);
  if (cachedBuf && token === playbackToken) {
    schedulePcmChunk(ctx, new Uint8Array(cachedBuf), DEFAULT_SAMPLE_RATE, token, notifyStart);
    await waitForScheduledAudioToFinish(ctx, token);
    return finishWrapper({ usedNeural: true });
  }

  // 2) Tenta streaming em tempo real pela Gemini Multimodal Live API (WebSocket)
  const liveRes = await streamViaGeminiLiveApi(clean, voiceName, cleanKey, ctx, token, notifyStart);
  if (token !== playbackToken) {
    return finishWrapper({ usedNeural: false });
  }
  if (liveRes.ok) {
    return finishWrapper({ usedNeural: true });
  }

  // 3) Stream de áudio neural Gemini via endpoint dedicado (mesma voz Aoede + AudioContext)
  const restRes = await speakViaGeminiRestAudio(clean, voiceName, cleanKey, ctx, token, notifyStart);
  if (restRes.ok) {
    return finishWrapper({ usedNeural: true });
  }

  return finishWrapper({
    usedNeural: false,
    fallbackReason: `Áudio neural Gemini indisponível no momento (${restRes.errorDetail || liveRes.errorDetail || 'erro de rede'}).`,
  });
}
