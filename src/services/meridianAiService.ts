import { runMeridianWebLlmEngine } from './engine/intentRouter';

export function sanitizeGeminiApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

export interface MeridianAiResult {
  reply: string;
  actionSummary?: string;
  undo?: () => Promise<void>;
}

/**
 * Informa o modo ativo do motor da Inteligência Meridian.
 */
export async function testGeminiApiKey(
  _rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  return {
    ok: true,
    message: 'Modo Estrito WebLLM (Qwen2.5-1.5B WebGPU f16/f32 + Fuse.js)',
  };
}

/**
 * Ponto de entrada principal da Inteligência Meridian.
 * Modo estrito WebLLM + Fuse.js: sem regex e sem fallback silencioso.
 */
export async function askMeridianAssistant(
  userMessage: string,
  _apiKey: string,
  options?: { onProgress?: (status: string) => void }
): Promise<MeridianAiResult> {
  const res = await runMeridianWebLlmEngine(userMessage, {
    onProgress: options?.onProgress,
  });
  return {
    reply: res.reply,
    actionSummary: res.actionSummary,
    undo: res.undo,
  };
}
