/**
 * Camada criptográfica 100% nativa via Web Crypto API (crypto.subtle).
 * - PIN local: SHA-256 com salt aleatório local (nunca armazena PIN em texto puro).
 * - Backup .meridian: PBKDF2 (100.000 iterações, SHA-256, salt 16 bytes) + AES-256-GCM (IV 12 bytes).
 */

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export interface EncryptedBackupEnvelope {
  format: 'meridian-encrypted-v1';
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  createdAt: string;
  salt: string;
  iv: string;
  ciphertext: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSaltHex(lengthBytes = 16): string {
  const buf = new Uint8Array(lengthBytes);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function hashPinWithSalt(pin: string, salt: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`meridian-pin-v1:${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export async function verifyPinWithSalt(pin: string, salt: string, expectedHash: string): Promise<boolean> {
  const computed = await hashPinWithSalt(pin, salt);
  if (computed.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i += 1) {
    diff |= computed.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveAesKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackupPayload(payload: unknown, password: string): Promise<EncryptedBackupEnvelope> {
  if (!password || password.length < 4) {
    throw new Error('Defina uma senha com pelo menos 4 caracteres para proteger o backup.');
  }

  const salt = new Uint8Array(SALT_BYTES);
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(password, salt, PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext);

  return {
    format: 'meridian-encrypted-v1',
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    createdAt: new Date().toISOString(),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptBackupEnvelope(
  envelope: unknown,
  password: string
): Promise<unknown> {
  if (!envelope || typeof envelope !== 'object') {
    throw new Error('Arquivo .meridian inválido.');
  }

  const obj = envelope as Record<string, unknown>;
  if (obj.format !== 'meridian-encrypted-v1' || typeof obj.salt !== 'string' || typeof obj.iv !== 'string' || typeof obj.ciphertext !== 'string') {
    throw new Error('Formato de arquivo .meridian não reconhecido.');
  }

  const iterations = Number(obj.iterations);
  if (!Number.isInteger(iterations) || iterations < 50_000 || iterations > 600_000) {
    throw new Error('Parâmetros criptográficos inválidos no arquivo.');
  }

  const salt = base64ToBytes(obj.salt);
  const iv = base64ToBytes(obj.iv);
  const ciphertext = base64ToBytes(obj.ciphertext);

  const key = await deriveAesKey(password, salt, iterations);

  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    const jsonText = new TextDecoder().decode(decrypted);
    return JSON.parse(jsonText);
  } catch {
    throw new Error('Senha incorreta ou arquivo .meridian corrompido.');
  }
}
