import { runMeridianGroqEngine } from './engine/intentRouter';
import {
  getStoredGroqApiKey,
  sanitizeGroqApiKey,
  saveStoredGroqApiKey,
  testGroqApiKey,
} from './engine/groqLlmService';

export {
  getStoredGroqApiKey,
  sanitizeGroqApiKey,
  saveStoredGroqApiKey,
  testGroqApiKey,
};

export function sanitizeGeminiApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

export interface MeridianAiResult {
  reply: string;
  actionSummary?: string;
  undo?: () => Promise<void>;
}

export async function testGeminiApiKey(
  _rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  return {
    ok: true,
    message: 'Motor de comandos ativo via Groq (use o campo Chave API Groq acima).',
  };
}

/**
 * Ponto de entrada principal da Inteligência Meridian.
 * Opera exclusivamente via API gratuita da Groq + Fuse.js (Fail-Fast, sem regex).
 */
export async function askMeridianAssistant(
  userMessage: string,
  groqApiKey: string,
  options?: { onProgress?: (status: string) => void }
): Promise<MeridianAiResult> {
  const res = await runMeridianGroqEngine(userMessage, {
    apiKey: groqApiKey,
    onProgress: options?.onProgress,
  });
  return {
    reply: res.reply,
    actionSummary: res.actionSummary,
    undo: res.undo,
  };
}
