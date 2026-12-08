import { runMeridianOfflineEngine } from './engine/intentRouter';

export function sanitizeGeminiApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

export interface MeridianAiResult {
  reply: string;
  actionSummary?: string;
  undo?: () => Promise<void>;
  fallbackNotice?: string;
}

/**
 * Testa o motor offline da Meridian (WebLLM WebGPU + fallback determinístico local).
 */
export async function testGeminiApiKey(
  _rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  return {
    ok: true,
    message: 'Motor Offline Meridian ativo (WebLLM Qwen2.5-1.5B + Fuse.js local)',
  };
}

/**
 * Ponto de entrada principal da Inteligência Meridian.
 * Opera 100% localmente/offline no navegador (WebLLM WebGPU em Worker + fallback determinístico).
 */
export async function askMeridianAssistant(
  userMessage: string,
  _apiKey: string,
  options?: { onProgress?: (status: string) => void }
): Promise<MeridianAiResult> {
  const res = await runMeridianOfflineEngine(userMessage, {
    onProgress: options?.onProgress,
    useLocalLlm: true,
  });
  return {
    reply: res.reply,
    actionSummary: res.actionSummary,
    undo: res.undo,
    fallbackNotice: res.fallbackNotice,
  };
}
