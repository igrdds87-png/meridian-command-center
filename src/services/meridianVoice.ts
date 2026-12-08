/**
 * Motor de Voz Neural da Meridian (100% Neural, ZERO window.speechSynthesis, Custo R$ 0,00)
 *
 * - Padrão Principal: Dora Neural (kokoro-js / Kokoro-82M-v1.0-ONNX voz pf_dora)
 *   * Roda 100% no navegador via ONNX/WASM, gratuito, ilimitado e sem chave de API.
 *   * Sem timeout na inicialização; exibe progresso real do download (~80 MB na 1ª vez)
 *     e fica salvo no Cache API + IndexedDB do navegador para uso instantâneo depois.
 * - Alternativa Opcional: Aoede HD (Google Cloud Text-to-Speech API).
 * - Transparência total: se qualquer motor falhar, retorna o erro exato na interface (nunca cai
 *   silenciosamente para voz robótica do navegador).
 */
import { openDB, type IDBPDatabase } from 'idb';

export type MeridianVoiceMode = 'dora-neural' | 'google-aoede';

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

const VOICE_MODE_KEY = 'meridian_cc_neural_voice_mode_v4';
const VOICE_CACHE_DB = 'MeridianVoiceCacheV4';
const VOICE_CACHE_STORE = 'voice_cache_audio';

let sharedAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let silentUnlockUrl: string | null = null;
let playbackToken = 0;
let voiceCacheDbPromise: Promise<IDBPDatabase> | null = null;

type KokoroInstance = {
  voices?: Record<string, unknown>;
  generate: (text: string, opts: { voice: string }) => Promise<{ toBlob: () => Blob }>;
};

const KOKORO_INSTALLED_VERSION = '1.2.1';

let kokoroReadyInstance: KokoroInstance | null = null;
let kokoroLoadingPromise: Promise<KokoroInstance> | null = null;
const progressListeners = new Set<(statusText: string) => void>();

function notifyProgress(msg: string): void {
  for (const fn of progressListeners) {
    try {
      fn(msg);
    } catch {
      // ignora
    }
  }
}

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
      return new Blob([row.buf], { type: row.mime || 'audio/wav' });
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
    await db.put(VOICE_CACHE_STORE, { buf, mime: blob.type || 'audio/wav' }, key);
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
    if (val === 'dora-neural' || val === 'google-aoede') return val;
  } catch {
    // ignora
  }
  return 'dora-neural';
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
 * Carrega o modelo Kokoro-82M-v1.0-ONNX (Dora Neural pf_dora) sem timeout, reportando progresso real
 * do download (~80 MB na 1ª execução) e mantendo em Cache API / memória para execuções instantâneas.
 */
async function ensureKokoroDoraLoaded(): Promise<KokoroInstance> {
  if (kokoroReadyInstance) return kokoroReadyInstance;

  if (!kokoroLoadingPromise) {
    kokoroLoadingPromise = (async () => {
      notifyProgress('Inicializando motor de voz neural (Dora)...');
      const mod = await import('kokoro-js');

      const tts = await mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
          if (typeof info?.progress === 'number' && Number.isFinite(info.progress)) {
            const pct = Math.min(100, Math.max(0, Math.round(info.progress)));
            notifyProgress(`Baixando motor de voz neural: ${pct}%...`);
          } else if (info?.status === 'initiate') {
            notifyProgress('Baixando motor de voz neural: 0%...');
          } else if (info?.status === 'ready') {
            notifyProgress('Motor neural pronto. Gerando áudio...');
          }
        },
      });

      const instance = tts as unknown as KokoroInstance;
      kokoroReadyInstance = instance;
      return instance;
    })().catch((err) => {
      kokoroLoadingPromise = null;
      throw err;
    });
  }

  return kokoroLoadingPromise;
}

async function clearLegacyKokoroCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const names = await caches.keys();
    for (const name of names) {
      if (name.toLowerCase().includes('transformers')) {
        const cache = await caches.open(name);
        const reqs = await cache.keys();
        for (const req of reqs) {
          if (req.url.includes('v0.19') || req.url.includes('Kokoro-82M-ONNX')) {
            await cache.delete(req);
          }
        }
      }
    }
  } catch {
    // ignora
  }
}

async function synthesizeWithKokoroDora(
  cleanText: string
): Promise<{ blob: Blob | null; errorDetail?: string }> {
  const cacheKey = `kokoro-pf_dora::${cleanText}`;
  const cached = await getCachedAudio(cacheKey);
  if (cached) return { blob: cached };

  try {
    await clearLegacyKokoroCaches();
    const tts = await ensureKokoroDoraLoaded();
    const availableVoices = tts.voices ? Object.keys(tts.voices) : [];
    if (!availableVoices.includes('pf_dora')) {
      return {
        blob: null,
        errorDetail: `kokoro-js v${KOKORO_INSTALLED_VERSION} (versão mais recente no npm) não inclui a voz portuguesa "pf_dora" — apenas vozes em inglês (${availableVoices.slice(0, 5).join(', ')}...). Para voz feminina neural real em pt-BR, selecione "Aoede HD" e ative a API gratuita Cloud Text-to-Speech (1M chars/mês) no Google Cloud Console.`,
      };
    }

    notifyProgress('Sintetizando fala neural (Dora)...');
    const audio = await tts.generate(cleanText, { voice: 'pf_dora' });
    const blob = audio.toBlob();
    void putCachedAudio(cacheKey, blob);
    return { blob };
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      blob: null,
      errorDetail: `Erro ao carregar Dora Neural (kokoro-js v${KOKORO_INSTALLED_VERSION}): ${detail}`,
    };
  }
}

async function synthesizeWithGoogleCloudAoede(
  cleanText: string,
  apiKey: string
): Promise<{ blob: Blob | null; errorDetail?: string }> {
  const cleanKey = (apiKey || '').replace(/[\s\r\n"']/g, '').trim();
  if (!cleanKey) {
    return {
      blob: null,
      errorDetail: 'Chave da API não configurada. Cole sua chave Google Cloud com Text-to-Speech API ativa.',
    };
  }

  const cacheKey = `gcp-aoede::${cleanText}`;
  const cached = await getCachedAudio(cacheKey);
  if (cached) return { blob: cached };

  let lastErr = '';
  for (const voiceName of ['pt-BR-Chirp3-HD-Aoede', 'pt-BR-Neural2-C']) {
    try {
      const res = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(cleanKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({
            input: { text: cleanText },
            voice: { languageCode: 'pt-BR', name: voiceName },
            audioConfig: { audioEncoding: 'MP3', speakingRate: 1.02 },
          }),
        }
      );

      if (!res.ok) {
        const raw = await res.text().catch(() => '');
        let msg = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(raw) as { error?: { status?: string; message?: string } };
          if (parsed?.error?.message) {
            msg = `HTTP ${res.status} (${parsed.error.status || 'ERROR'}): ${parsed.error.message.slice(0, 180)}`;
          }
        } catch {
          if (raw) msg = `HTTP ${res.status}: ${raw.slice(0, 140)}`;
        }
        lastErr = msg;
        continue;
      }

      const json = (await res.json()) as { audioContent?: string };
      if (!json.audioContent) {
        lastErr = 'Google Cloud TTS retornou resposta sem audioContent.';
        continue;
      }

      const binary = atob(json.audioContent);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/mpeg' });
      void putCachedAudio(cacheKey, blob);
      return { blob };
    } catch (err) {
      lastErr = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
  }

  return { blob: null, errorDetail: `Erro Google Cloud TTS (Aoede HD): ${lastErr}` };
}

/**
 * Executa exclusivamente o motor de voz neural escolhido (Dora Neural padrão ou Aoede HD).
 * NUNCA cai silenciosamente para a voz robótica do navegador.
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

  if (opts.onProgress) progressListeners.add(opts.onProgress);

  const finish = (res: MeridianSpeakResult): MeridianSpeakResult => {
    if (opts.onProgress) {
      opts.onProgress('');
      progressListeners.delete(opts.onProgress);
    }
    opts.onAudioEnd?.();
    return res;
  };

  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) return finish({ usedNeural: false });

  stopMeridianVoice();
  const token = playbackToken;
  const mode: MeridianVoiceMode = opts.overrideMode ?? getSavedNeuralVoiceMode();

  if (mode === 'google-aoede') {
    notifyProgress('Gerando voz Aoede HD (Google Cloud)...');
    const gRes = await synthesizeWithGoogleCloudAoede(clean, geminiApiKey || '');
    if (token !== playbackToken) return finish({ usedNeural: false });
    if (gRes.blob) {
      const ok = await playAudioBlob(gRes.blob, token, opts.onAudioStart);
      return finish({ usedNeural: ok });
    }
    return finish({ usedNeural: false, fallbackReason: gRes.errorDetail });
  }

  // Padrão principal: Dora Neural (kokoro-js pf_dora — gratuito, ilimitado, sem chave)
  const doraRes = await synthesizeWithKokoroDora(clean);
  if (token !== playbackToken) return finish({ usedNeural: false });
  if (doraRes.blob) {
    const ok = await playAudioBlob(doraRes.blob, token, opts.onAudioStart);
    return finish({ usedNeural: ok });
  }

  return finish({ usedNeural: false, fallbackReason: doraRes.errorDetail });
}
