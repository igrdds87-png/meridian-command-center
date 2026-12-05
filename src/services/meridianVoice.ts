/**
 * Motor de Voz Neural Humana da Meridian (Gemini 2.5 Flash Preview TTS — custo R$ 0,00)
 * Converte audio/L16 (PCM 24 kHz) em audio/wav reproduzível no PC e no Android Chrome,
 * com desbloqueio de áudio no gesto do usuário e fallback transparente por frases offline.
 */
import { sanitizeGeminiApiKey } from './meridianAiService';
import { sanitizeTextForSpeech, selectFemalePtBrVoice } from './meridianVoiceService';

export type MeridianVoiceMode = 'Aoede' | 'Kore' | 'Leda' | 'offline';

export interface MeridianSpeakResult {
  usedNeural: boolean;
  fallbackReason?: string;
}

const VOICE_MODE_KEY = 'meridian_cc_neural_voice_mode_v1';
const GEMINI_TTS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';

let sharedAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let silentUnlockUrl: string | null = null;
let speechCancelToken = 0;

function getSilentWavUrl(): string {
  if (silentUnlockUrl) return silentUnlockUrl;
  // 0.05s de silêncio PCM 16-bit 8kHz mono (400 samples = 800 bytes)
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
 * Desbloqueia o elemento de áudio dentro do clique/toque do usuário (essencial no Android Chrome)
 * antes de qualquer requisição assíncrona à API TTS.
 */
export function unlockMeridianAudio(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!sharedAudioEl) {
      sharedAudioEl = new Audio();
      sharedAudioEl.preload = 'auto';
    }
    // Reproduz um WAV silencioso de 50ms dentro do gesto síncrono do usuário para liberar
    // definitivamente o HTMLAudioElement no Desktop Chrome e no Android Chrome
    sharedAudioEl.muted = false;
    sharedAudioEl.volume = 1;
    sharedAudioEl.src = getSilentWavUrl();
    void sharedAudioEl.play().catch(() => {});

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 250);
    }
  } catch {
    // ignora
  }
}

export function stopMeridianVoice(): void {
  speechCancelToken += 1;
  if (sharedAudioEl) {
    try {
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

/**
 * Decodifica Base64 PCM (16-bit signed LE, mono, 24000 Hz) e adiciona cabeçalho RIFF/WAV de 44 bytes.
 */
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
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  return new Blob([header, pcmBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}

function speakOfflineBySentences(cleanText: string, token: number): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const sentences = cleanText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return;

  const voice = selectFemalePtBrVoice();
  let idx = 0;

  const speakNext = () => {
    if (token !== speechCancelToken || idx >= sentences.length) return;
    const utter = new SpeechSynthesisUtterance(sentences[idx]);
    utter.lang = 'pt-BR';
    utter.rate = 1.04;
    utter.pitch = 1.02;
    if (voice) utter.voice = voice;
    utter.onend = () => {
      idx += 1;
      if (token === speechCancelToken && idx < sentences.length) {
        window.setTimeout(speakNext, 140);
      }
    };
    window.speechSynthesis.speak(utter);
  };

  speakNext();
}

/**
 * Sintetiza e reproduz a fala da Inteligência Meridian com voz neural humana (Aoede, Kore ou Leda)
 * via gemini-2.5-flash-preview-tts, com fallback transparente por frases offline.
 */
export async function speakMeridianNeural(
  rawText: string,
  apiKey?: string,
  overrideMode?: MeridianVoiceMode
): Promise<MeridianSpeakResult> {
  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) return { usedNeural: false };

  stopMeridianVoice();
  const token = speechCancelToken;
  const mode = overrideMode ?? getSavedNeuralVoiceMode();
  const cleanKey = sanitizeGeminiApiKey(apiKey || '');

  if (mode === 'offline') {
    speakOfflineBySentences(clean, token);
    return { usedNeural: false };
  }

  if (!cleanKey) {
    speakOfflineBySentences(clean, token);
    return {
      usedNeural: false,
      fallbackReason: 'Chave da API Gemini não configurada (usando voz local offline).',
    };
  }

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
                text: `Leia o texto a seguir em português do Brasil com entonação feminina natural, humana, calma e fluidez conversacional: ${clean}`,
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
          detail = `HTTP ${res.status} (${[parsed.error.status, parsed.error.message].filter(Boolean).join(' — ').slice(0, 140)})`;
        }
      } catch {
        // mantém HTTP status
      }
      if (token === speechCancelToken) speakOfflineBySentences(clean, token);
      return {
        usedNeural: false,
        fallbackReason: `Voz neural indisponível: ${detail}. Usando voz local offline.`,
      };
    }

    if (token !== speechCancelToken) return { usedNeural: false };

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
      if (token === speechCancelToken) speakOfflineBySentences(clean, token);
      return {
        usedNeural: false,
        fallbackReason: 'API TTS não retornou áudio (usando voz local offline).',
      };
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

    const url = URL.createObjectURL(audioBlob);
    activeAudioUrl = url;
    const audio = sharedAudioEl || new Audio();
    sharedAudioEl = audio;
    audio.src = url;

    const cleanupUrl = () => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
    };
    audio.onended = cleanupUrl;
    audio.onerror = cleanupUrl;

    await audio.play();
    return { usedNeural: true };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    if (token === speechCancelToken) {
      speakOfflineBySentences(clean, token);
    }
    return {
      usedNeural: false,
      fallbackReason: `Falha na voz neural (${msg}). Usando voz local offline.`,
    };
  }
}
