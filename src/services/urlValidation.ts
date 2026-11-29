/**
 * Validação estrita de URLs externas.
 * Aceita exclusivamente o protocolo https:, bloqueando vetores javascript:, data:, vbscript: e http:.
 */

export interface UrlValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function validateHttpsUrl(raw: string, allowEmpty = false): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (allowEmpty) return { valid: true, normalized: '' };
    return { valid: false, normalized: '', error: 'Informe uma URL válida iniciada por https://' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalized: '', error: 'URL inválida. Utilize o formato completo https://...' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalized: '',
      error: 'Por segurança, apenas endereços com protocolo https:// são permitidos.',
    };
  }

  if (!parsed.hostname || parsed.hostname.length < 3 || !parsed.hostname.includes('.')) {
    return {
      valid: false,
      normalized: '',
      error: 'Informe um domínio completo válido (ex.: https://exemplo.com).',
    };
  }

  return { valid: true, normalized: parsed.toString() };
}

export function isSafeHttpsUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  return validateHttpsUrl(raw, false).valid;
}
