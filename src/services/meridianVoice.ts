/**
 * Motor de Voz Neural Humana da Meridian (Gemini Native Audio — custo R$ 0,00)
 * com fallback automático em frases via Web Speech API (offline).
 */
import { sanitizeGeminiApiKey } from './meridianAiService';
import { sanitizeTextForSpeech, selectFemalePtBrVoice } from './meridianVoiceService';

export type MeridianVoiceMode = 'Aoede' | 'Leda' | 'offline';

const VOICE_MODE_KEY = 'meridian_cc_neural_voice_mode_v1';
const GEMINI_TTS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';

let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let speechCancelToken = 0;

export function getSavedNeuralVoiceMode(): MeridianVoiceMode {
  try {
    const val = localStorage.getItem(VOICE_MODE_KEY);
    if (val === 'Aoede' || val === 'Leda' || val === 'offline') return val;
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

export function stopMeridianVoice(): void {
  speechCancelToken += 1;
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // ignora
    }
    activeAudioEl = null;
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
 * Converte PCM linear 16-bit (audio/L16) retornado pelo Gemini em um Blob WAV reproduzível no HTMLAudioElement.
 */
function pcm16ToWavBlob(pcmBytes: Uint8Array, sampleRate = 24000, numChannels = 1): Blob {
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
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
 * Sintetiza e reproduz a fala da Inteligência Meridian com voz neural humana (Aoede ou Leda)
 * via Gemini Native Audio, com fallback automático por frases offline.
 */
export async function speakMeridianNeural(
  rawText: string,
  apiKey?: string,
  overrideMode?: MeridianVoiceMode
): Promise<void> {
  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) return;

  stopMeridianVoice();
  const token = speechCancelToken;
  const mode = overrideMode ?? getSavedNeuralVoiceMode();
  const cleanKey = sanitizeGeminiApiKey(apiKey || '');

  if (mode === 'offline' || !cleanKey) {
    speakOfflineBySentences(clean, token);
    return;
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
                text: `Leia o texto a seguir em português do Brasil com locução feminina natural, calma, calorosa e bem articulada, sem adicionar palavras extras:\n\n${clean}`,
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

    if (!res.ok || token !== speechCancelToken) {
      if (token === speechCancelToken) speakOfflineBySentences(clean, token);
      return;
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
    if (!inline?.data || token !== speechCancelToken) {
      if (token === speechCancelToken) speakOfflineBySentences(clean, token);
      return;
    }

    const bytes = base64ToUint8Array(inline.data);
    const mime = (inline.mimeType || '').toLowerCase();
    let audioBlob: Blob;

    if (mime.includes('pcm') || mime.includes('l16') || !mime) {
      const rateMatch = mime.match(/rate=(\d+)/);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      audioBlob = pcm16ToWavBlob(bytes, sampleRate, 1);
    } else {
      audioBlob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
    }

    const url = URL.createObjectURL(audioBlob);
    activeAudioUrl = url;
    const audio = new Audio(url);
    activeAudioEl = audio;
    audio.onended = () => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
        activeAudioEl = null;
      }
    };
    await audio.play();
  } catch {
    if (token === speechCancelToken) {
      speakOfflineBySentences(clean, token);
    }
  }
}
