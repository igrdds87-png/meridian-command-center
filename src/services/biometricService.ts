/**
 * Biometria Nativa do Dispositivo via WebAuthn (Platform Authenticator).
 * Permite desbloqueio com digital, Face ID ou Windows Hello em 1 toque,
 * mantendo o PIN local (SHA-256) sempre disponível como fallback.
 */

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function isPlatformBiometricAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    return false;
  }
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function registerDeviceBiometric(): Promise<string> {
  const supported = await isPlatformBiometricAvailable();
  if (!supported) {
    throw new Error('Este dispositivo ou navegador não possui biometria WebAuthn disponível.');
  }

  const challenge = new Uint8Array(32);
  const userId = new Uint8Array(16);
  crypto.getRandomValues(challenge);
  crypto.getRandomValues(userId);

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: challenge as BufferSource,
      rp: {
        name: 'Meridian Command Center',
        id: window.location.hostname,
      },
      user: {
        id: userId as BufferSource,
        name: 'senhor.igor@meridian.local',
        displayName: 'Senhor Igor',
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60_000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Cadastro de biometria cancelado.');
  }

  return bytesToBase64Url(new Uint8Array(credential.rawId));
}

export async function verifyDeviceBiometric(credentialIdBase64Url: string): Promise<boolean> {
  if (!credentialIdBase64Url) return false;
  const supported = await isPlatformBiometricAvailable();
  if (!supported) return false;

  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  const rawId = base64UrlToBytes(credentialIdBase64Url);

  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: challenge as BufferSource,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            id: rawId as BufferSource,
            type: 'public-key',
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return Boolean(assertion);
  } catch {
    return false;
  }
}
