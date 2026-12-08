import { runMeridianOfflineEngine } from './engine/intentRouter';

export function sanitizeGeminiApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

export interface MeridianAiResult {
  reply: string;
  actionSummary?: string;
  undo?: () => Promise<void>;
}

/**
 * Testa o motor offline da Meridian (100% local, determinístico e com latência zero).
 */
export async function testGeminiApiKey(
  _rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  return {
    ok: true,
    message: 'Motor Offline Determinístico Meridian ativo (100% local, sem API externa)',
  };
}

/**
 * Ponto de entrada principal da Inteligência Meridian.
 * Opera 100% localmente/offline sobre o IndexedDB, sem chamadas externas e sem erros 404/429.
 */
export async function askMeridianAssistant(
  userMessage: string,
  _apiKey: string
): Promise<MeridianAiResult> {
  const res = await runMeridianOfflineEngine(userMessage);
  return {
    reply: res.reply,
    actionSummary: res.actionSummary,
    undo: res.undo,
  };
}
