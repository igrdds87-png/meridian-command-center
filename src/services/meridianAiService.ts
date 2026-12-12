import { processVoiceCommand, type VoiceEngineResult } from './engine/voiceEngine';
import { processNaturalCommand } from './engine/naturalEngine';

export function sanitizeGeminiApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

export function sanitizeGroqApiKey(raw: string): string {
  return String(raw || '').replace(/[\s\r\n"']/g, '').trim();
}

export function getStoredGroqApiKey(_prefKey?: string): string {
  return '';
}

export function saveStoredGroqApiKey(_raw: string): void {
  // motor 100% local
}

export type MeridianAiResult = VoiceEngineResult;

export async function testGeminiApiKey(
  _rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  return { ok: true, message: 'Motor de voz 100% local ativo (sem API externa).' };
}

export async function testGroqApiKey(
  _rawApiKey: string
): Promise<{ ok: boolean; message: string }> {
  return { ok: true, message: 'Motor de voz 100% local ativo (sem API externa).' };
}

export async function askMeridianAssistant(
  userMessage: string,
  _unusedKey?: string,
  _options?: { onProgress?: (status: string) => void }
): Promise<MeridianAiResult> {
  return (await processNaturalCommand(userMessage)) || processVoiceCommand(userMessage);
}
