/**
 * Motor de Voz Neural da Meridian (Desacoplado da geração de texto Gemini — Custo R$ 0,00)
 * - ZERO window.speechSynthesis (voz robótica proibida)
 * - ZERO uso de Gemini 2.5 Native Audio (economiza 100% da cota de texto)
 *
 * Provedores suportados:
 * 1. Edge Neural TTS (WebSocket SSML, timeout estrito de 5s):
 *    - pt-BR-ThalitaNeural (padrão)
 *    - pt-BR-FranciscaNeural
 * 2. Azure Speech Services REST (Camada Gratuita F0 — 500 mil chars/mês, opcional)
 * 3. Google Cloud Text-to-Speech REST (Camada Gratuita — 1M chars/mês, pt-BR-Chirp3-HD-Aoede / pt-BR-Neural2-C)
 */
import { openDB, type IDBPDatabase } from 'idb';

export type MeridianVoiceMode =
  | 'pt-BR-ThalitaNeural'
  | 'pt-BR-FranciscaNeural'
  | 'pt-BR-Chirp3-HD-Aoede';

export interface MeridianSpeakResult {
  usedNeural: boolean;
  fallbackReason?: string;
}

export interface MeridianSpeakOptions {
  overrideMode?: MeridianVoiceMode;
  ttsExtraApiKey?: string;
  ttsAzureRegion?: string;
  onAudioStart?: () => void;
  onAudioEnd?: () => void;
}

const VOICE_MODE_KEY = 'meridian_cc_neural_voice_mode_v2';
const VOICE_CACHE_DB = 'MeridianVoiceCacheV3';
const VOICE_CACHE_STORE = 'voice_cache_mp3';
const EDGE_WS_TIMEOUT_MS = 5000;
const EDGE_TRUSTED_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_WS_ENDPOINT = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${EDGE_TRUSTED_TOKEN}`;

let sharedAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let activeWs: WebSocket | null = null;
let silentUnlockUrl: string | null = null;
let playbackToken = 0;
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

async function getCachedMp3(key: string): Promise<Blob | null> {
  try {
    const db = await getVoiceCacheDb();
    const buf = (await db.get(VOICE_CACHE_STORE, key)) as ArrayBuffer | undefined;
    if (buf && buf.byteLength > 128) return new Blob([buf], { type: 'audio/mpeg' });
  } catch {
    // ignora
  }
  return null;
}

async function putCachedMp3(key: string, blob: Blob): Promise<void> {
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
    if (
      val === 'pt-BR-ThalitaNeural' ||
      val === 'pt-BR-FranciscaNeural' ||
      val === 'pt-BR-Chirp3-HD-Aoede'
    ) {
      return val;
    }
  } catch {
    // ignora
  }
  return 'pt-BR-ThalitaNeural';
}

export function saveNeuralVoiceMode(mode: MeridianVoiceMode): void {
  try {
    localStorage.setItem(VOICE_MODE_KEY, mode);
  } catch {
    // ignora
  }
}

/**
 * Remove asteriscos (*), hashtags (#), crases, links e emojis antes da síntese de voz.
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

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildSsml(text: string, voiceName: string): string {
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='pt-BR'><voice name='${voiceName}'><prosody rate='+2%' pitch='+0Hz'>${escapeXml(text)}</prosody></voice></speak>`;
}

function randomHex32(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Pré-aquece o elemento global HTMLAudioElement no gesto síncrono do usuário (PC e Android Chrome).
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
  } catch {
    // ignora
  }
}

/**
 * Interrompe e limpa imediatamente qualquer áudio ou WebSocket em reprodução.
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

/**
 * 1) Edge Neural TTS via WebSocket SSML (timeout estrito de 5s)
 */
function synthesizeViaEdgeWs(
  cleanText: string,
  voiceName: 'pt-BR-ThalitaNeural' | 'pt-BR-FranciscaNeural',
  token: number
): Promise<{ blob: Blob | null; errorDetail?: string }> {
  return new Promise((resolve) => {
    if (typeof WebSocket === 'undefined') {
      resolve({ blob: null, errorDetail: 'WebSocket indisponível' });
      return;
    }

    let settled = false;
    const audioChunks: Uint8Array[] = [];
    const reqId = randomHex32();

    const finish = (blob: Blob | null, errorDetail?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (activeWs === ws) activeWs = null;
      try {
        ws.close();
      } catch {
        // ignora
      }
      resolve({ blob, errorDetail });
    };

    let ws: WebSocket;
    try {
      ws = new WebSocket(`${EDGE_WS_ENDPOINT}&ConnectionId=${reqId}`);
      ws.binaryType = 'arraybuffer';
      activeWs = ws;
    } catch (err) {
      resolve({ blob: null, errorDetail: err instanceof Error ? err.message : 'Erro ao abrir WS' });
      return;
    }

    const timer = window.setTimeout(() => {
      finish(null, 'Edge TTS indisponível (timeout de 5s — bloqueio CORS/Origin no navegador)');
    }, EDGE_WS_TIMEOUT_MS);

    ws.onopen = () => {
      if (token !== playbackToken) {
        finish(null);
        return;
      }
      const ts = new Date().toUTCString();
      const configMsg =
        `X-Timestamp:${ts}\r\n` +
        `Content-Type:application/json; charset=utf-8\r\n` +
        `Path:speech.config\r\n\r\n` +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
              },
            },
          },
        });
      ws.send(configMsg);

      const ssml = buildSsml(cleanText, voiceName);
      const ssmlMsg =
        `X-RequestId:${reqId}\r\n` +
        `Content-Type:application/ssml+xml\r\n` +
        `X-Timestamp:${ts}Z\r\n` +
        `Path:ssml\r\n\r\n` +
        ssml;
      ws.send(ssmlMsg);
    };

    ws.onmessage = (ev) => {
      if (token !== playbackToken) {
        finish(null);
        return;
      }
      if (typeof ev.data === 'string') {
        if (ev.data.includes('Path:turn.end')) {
          if (audioChunks.length > 0) {
            const blob = new Blob(
              audioChunks.map((c) => c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength) as ArrayBuffer),
              { type: 'audio/mpeg' }
            );
            finish(blob);
          } else {
            finish(null, 'Edge TTS não retornou áudio');
          }
        }
        return;
      }
      if (ev.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(ev.data);
        if (bytes.byteLength < 2) return;
        const headerLen = (bytes[0] << 8) | bytes[1];
        const headerEnd = 2 + headerLen;
        if (headerEnd < bytes.byteLength) {
          audioChunks.push(bytes.subarray(headerEnd));
        }
      }
    };

    ws.onerror = () => {
      finish(null, 'Edge TTS bloqueado pelo navegador/Origin (configure uma chave gratuita Azure ou Google Cloud TTS nas Configurações)');
    };

    ws.onclose = () => {
      if (!settled) {
        finish(null, 'Conexão Edge TTS encerrada antes do áudio');
      }
    };
  });
}

/**
 * 2) Azure Speech Services REST (Camada Gratuita F0 — 500k chars/mês)
 */
async function synthesizeViaAzureRest(
  cleanText: string,
  voiceName: 'pt-BR-ThalitaNeural' | 'pt-BR-FranciscaNeural',
  apiKey: string,
  region = 'brazilsouth'
): Promise<{ blob: Blob | null; errorDetail?: string }> {
  const cleanRegion = (region || 'brazilsouth').trim().toLowerCase();
  try {
    const res = await fetch(
      `https://${encodeURIComponent(cleanRegion)}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': apiKey,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        },
        body: buildSsml(cleanText, voiceName),
      }
    );
    if (!res.ok) {
      return { blob: null, errorDetail: `Azure Speech HTTP ${res.status}` };
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 128) return { blob: null, errorDetail: 'Azure retornou áudio vazio' };
    return { blob: new Blob([buf], { type: 'audio/mpeg' }) };
  } catch (err) {
    return { blob: null, errorDetail: err instanceof Error ? err.message : 'Erro Azure TTS' };
  }
}

/**
 * 3) Google Cloud Text-to-Speech REST (Camada Gratuita — 1M chars/mês, Chirp3-HD-Aoede / Neural2-C)
 */
async function synthesizeViaGoogleCloudTts(
  cleanText: string,
  apiKey: string
): Promise<{ blob: Blob | null; errorDetail?: string }> {
  const voicesToTry = ['pt-BR-Chirp3-HD-Aoede', 'pt-BR-Neural2-C'];
  let lastErr = '';

  for (const voiceName of voicesToTry) {
    try {
      const res = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`,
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
        lastErr = `Google Cloud TTS HTTP ${res.status}${raw ? ` (${raw.slice(0, 90)})` : ''}`;
        continue;
      }

      const json = (await res.json()) as { audioContent?: string };
      if (!json.audioContent) {
        lastErr = 'Google Cloud TTS sem audioContent';
        continue;
      }

      const binary = atob(json.audioContent);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/mpeg' }) };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Erro Google Cloud TTS';
    }
  }

  return { blob: null, errorDetail: lastErr || 'Erro Google Cloud TTS' };
}

function playMp3Blob(blob: Blob, token: number, onStart?: () => void): Promise<boolean> {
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
 * Sintetiza e reproduz a voz neural da Meridian (Edge TTS / Azure F0 / Google Cloud TTS).
 * Zero window.speechSynthesis. Nunca trava o texto na tela.
 */
export async function speakMeridianNeural(
  rawText: string,
  fallbackGoogleKey?: string,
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
  const extraKey = (opts.ttsExtraApiKey || '').replace(/[\s\r\n"']/g, '').trim();
  const googleKey = extraKey.startsWith('AIza')
    ? extraKey
    : (fallbackGoogleKey || '').replace(/[\s\r\n"']/g, '').trim();
  const azureKey = extraKey && !extraKey.startsWith('AIza') ? extraKey : '';
  const azureRegion = opts.ttsAzureRegion || 'brazilsouth';

  // 1) Cache local MP3 instantâneo
  const cacheKey = `${mode}::${clean}`;
  const cached = await getCachedMp3(cacheKey);
  if (cached && token === playbackToken) {
    const ok = await playMp3Blob(cached, token, opts.onAudioStart);
    return finish({ usedNeural: ok });
  }

  // 2) Modo Google Cloud TTS (Aoede HD — 1M chars grátis)
  if (mode === 'pt-BR-Chirp3-HD-Aoede') {
    if (!googleKey) {
      return finish({
        usedNeural: false,
        fallbackReason: 'Adicione sua chave Google Cloud TTS em Configurações para usar Aoede HD.',
      });
    }
    const gRes = await synthesizeViaGoogleCloudTts(clean, googleKey);
    if (token !== playbackToken) return finish({ usedNeural: false });
    if (gRes.blob) {
      void putCachedMp3(cacheKey, gRes.blob);
      const ok = await playMp3Blob(gRes.blob, token, opts.onAudioStart);
      return finish({ usedNeural: ok });
    }
    return finish({
      usedNeural: false,
      fallbackReason: gRes.errorDetail || 'Google Cloud TTS indisponível.',
    });
  }

  // 3) Se o usuário configurou chave Azure Speech F0, usa direto (oficial, sem CORS)
  if (azureKey) {
    const azRes = await synthesizeViaAzureRest(clean, mode, azureKey, azureRegion);
    if (token !== playbackToken) return finish({ usedNeural: false });
    if (azRes.blob) {
      void putCachedMp3(cacheKey, azRes.blob);
      const ok = await playMp3Blob(azRes.blob, token, opts.onAudioStart);
      return finish({ usedNeural: ok });
    }
    return finish({
      usedNeural: false,
      fallbackReason: azRes.errorDetail || 'Azure Speech indisponível.',
    });
  }

  // 4) Edge Neural TTS gratuito sem chave (timeout estrito de 5s)
  const edgeRes = await synthesizeViaEdgeWs(clean, mode, token);
  if (token !== playbackToken) return finish({ usedNeural: false });
  if (edgeRes.blob) {
    void putCachedMp3(cacheKey, edgeRes.blob);
    const ok = await playMp3Blob(edgeRes.blob, token, opts.onAudioStart);
    return finish({ usedNeural: ok });
  }

  // 5) Se Edge falhar (ex.: bloqueio Origin) e houver chave Google Cloud configurada, tenta Google Cloud TTS
  if (extraKey.startsWith('AIza')) {
    const gRes = await synthesizeViaGoogleCloudTts(clean, extraKey);
    if (token !== playbackToken) return finish({ usedNeural: false });
    if (gRes.blob) {
      void putCachedMp3(cacheKey, gRes.blob);
      const ok = await playMp3Blob(gRes.blob, token, opts.onAudioStart);
      return finish({ usedNeural: ok });
    }
  }

  return finish({
    usedNeural: false,
    fallbackReason:
      edgeRes.errorDetail ||
      'Áudio indisponível no momento. Configure uma chave gratuita Azure F0 ou Google Cloud TTS nas Configurações.',
  });
}
