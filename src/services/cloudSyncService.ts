import { openDB } from 'idb';
import {
  applyImportedBackup,
  buildBackupPayload,
  validateAndSanitizeBackup,
} from '../database/backupService';
import type { MeridianBackupPayload } from '../database/types';
import { decryptBackupEnvelope, encryptBackupPayload } from './cryptoService';

/**
 * Sincronização Zero-Knowledge via GitHub Gist Privado (Custo R$ 0,00).
 * - Todo o payload JSON é criptografado localmente (PBKDF2 + AES-256-GCM) com a Senha Mestre
 *   de Sincronização ANTES de sair do navegador.
 * - O Personal Access Token (escopo gist) e a Senha Mestre são armazenados localmente
 *   cifrados por uma CryptoKey AES-GCM não-exportável mantida no IndexedDB (MeridianKeystore).
 * - Arquivo exclusivo `meridian-command-center-sync.json`, 100% isolado do Gist financeiro.
 */

const CLOUD_META_KEY = 'meridian_cc_cloud_meta_v1';
const LOCAL_UPDATED_AT_KEY = 'meridian_cc_local_updated_at_v1';
const KEYSTORE_DB = 'MeridianKeystore';
const KEYSTORE_STORE = 'keys';
const DEVICE_KEY_ID = 'sync_device_key_v1';
export const SYNC_GIST_FILENAME = 'meridian-command-center-sync.json';

interface EncryptedSecretBlob {
  iv: string;
  data: string;
}

export interface CloudSyncMeta {
  connected: boolean;
  username: string;
  gistId: string;
  lastSyncedAt: string | null;
  lastRemoteUpdatedAt: string | null;
  encSecrets: EncryptedSecretBlob | null;
}

interface DecryptedSecrets {
  token: string;
  passphrase: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

async function getOrCreateDeviceKey(): Promise<CryptoKey> {
  const db = await openDB(KEYSTORE_DB, 1, {
    upgrade(upgradeDb) {
      if (!upgradeDb.objectStoreNames.contains(KEYSTORE_STORE)) {
        upgradeDb.createObjectStore(KEYSTORE_STORE);
      }
    },
  });

  const existing = (await db.get(KEYSTORE_STORE, DEVICE_KEY_ID)) as CryptoKey | undefined;
  if (existing) return existing;

  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  await db.put(KEYSTORE_STORE, key, DEVICE_KEY_ID);
  return key;
}

async function encryptLocalSecrets(secrets: DecryptedSecrets): Promise<EncryptedSecretBlob> {
  const key = await getOrCreateDeviceKey();
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(secrets));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, encoded);
  return {
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptLocalSecrets(blob: EncryptedSecretBlob): Promise<DecryptedSecrets> {
  const key = await getOrCreateDeviceKey();
  const iv = base64ToBytes(blob.iv);
  const data = base64ToBytes(blob.data);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    data as BufferSource
  );
  return JSON.parse(new TextDecoder().decode(plain)) as DecryptedSecrets;
}

export function touchLocalUpdatedAt(): string {
  const now = new Date().toISOString();
  try {
    localStorage.setItem(LOCAL_UPDATED_AT_KEY, now);
  } catch {
    // ignore
  }
  return now;
}

export function getLocalUpdatedAt(): string {
  try {
    return localStorage.getItem(LOCAL_UPDATED_AT_KEY) || '';
  } catch {
    return '';
  }
}

export function loadCloudSyncMeta(): CloudSyncMeta {
  try {
    const raw = localStorage.getItem(CLOUD_META_KEY);
    if (!raw) {
      return {
        connected: false,
        username: '',
        gistId: '',
        lastSyncedAt: null,
        lastRemoteUpdatedAt: null,
        encSecrets: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<CloudSyncMeta>;
    return {
      connected: Boolean(parsed.connected && parsed.gistId && parsed.encSecrets),
      username: parsed.username || '',
      gistId: parsed.gistId || '',
      lastSyncedAt: parsed.lastSyncedAt || null,
      lastRemoteUpdatedAt: parsed.lastRemoteUpdatedAt || null,
      encSecrets: parsed.encSecrets || null,
    };
  } catch {
    return {
      connected: false,
      username: '',
      gistId: '',
      lastSyncedAt: null,
      lastRemoteUpdatedAt: null,
      encSecrets: null,
    };
  }
}

function saveCloudSyncMeta(meta: CloudSyncMeta): void {
  try {
    localStorage.setItem(CLOUD_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export function disconnectCloudSync(): void {
  try {
    localStorage.removeItem(CLOUD_META_KEY);
  } catch {
    // ignore
  }
}

async function githubFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  return res;
}

async function verifyGithubToken(token: string): Promise<string> {
  const res = await githubFetch('https://api.github.com/user', token);
  if (!res.ok) {
    throw new Error('Token do GitHub inválido ou sem permissão. Verifique se possui o escopo "gist".');
  }
  const json = (await res.json()) as { login?: string };
  if (!json.login) {
    throw new Error('Não foi possível identificar o usuário do GitHub.');
  }
  return json.login;
}

async function findExistingCommandCenterGist(token: string): Promise<string | null> {
  for (let page = 1; page <= 3; page += 1) {
    const res = await githubFetch(
      `https://api.github.com/gists?per_page=100&page=${page}`,
      token
    );
    if (!res.ok) break;
    const gists = (await res.json()) as Array<{
      id: string;
      files?: Record<string, unknown>;
    }>;
    const found = gists.find((g) => g.files && Object.prototype.hasOwnProperty.call(g.files, SYNC_GIST_FILENAME));
    if (found) return found.id;
    if (gists.length < 100) break;
  }
  return null;
}

function hasMeaningfulLocalData(payload: MeridianBackupPayload): boolean {
  const fin = payload.data.finance;
  const hasFinance =
    Boolean(fin) &&
    (fin.expenses.length > 0 ||
      fin.incomeConfig.defaults.salario > 0 ||
      fin.incomeConfig.defaults.extra > 0 ||
      Object.keys(fin.statuses).length > 0);
  return (
    hasFinance ||
    payload.data.reminders.length > 0 ||
    payload.data.reminderLists.length > 0 ||
    payload.data.academicSubjects.length > 0 ||
    payload.data.academicActivities.length > 0 ||
    payload.data.calendarEvents.length > 0
  );
}

async function fetchRemoteEncryptedPayload(
  gistId: string,
  token: string,
  passphrase: string
): Promise<{ payload: MeridianBackupPayload; remoteUpdatedAt: string }> {
  const res = await githubFetch(`https://api.github.com/gists/${gistId}`, token);
  if (!res.ok) {
    throw new Error('Não foi possível ler o Gist privado de sincronização.');
  }
  const gist = (await res.json()) as {
    updated_at?: string;
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = gist.files?.[SYNC_GIST_FILENAME];
  if (!file) {
    throw new Error('Arquivo de sincronização não encontrado no Gist.');
  }

  let rawText = file.content || '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url);
    if (!rawRes.ok) throw new Error('Falha ao baixar conteúdo completo do Gist.');
    rawText = await rawRes.text();
  }

  const envelope = JSON.parse(rawText);
  const decrypted = await decryptBackupEnvelope(envelope, passphrase);
  const validated = validateAndSanitizeBackup(decrypted);

  return {
    payload: validated,
    remoteUpdatedAt: gist.updated_at || validated.exportedAt,
  };
}

async function pushPayloadToGist(
  gistId: string,
  token: string,
  passphrase: string,
  payload: MeridianBackupPayload
): Promise<string> {
  const envelope = await encryptBackupPayload(payload, passphrase);
  const res = await githubFetch(`https://api.github.com/gists/${gistId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({
      files: {
        [SYNC_GIST_FILENAME]: {
          content: JSON.stringify(envelope, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error('Falha ao enviar pacote criptografado para o GitHub Gist.');
  }
  const updated = (await res.json()) as { updated_at?: string };
  return updated.updated_at || new Date().toISOString();
}

async function createPrivateSyncGist(
  token: string,
  passphrase: string,
  payload: MeridianBackupPayload
): Promise<{ gistId: string; updatedAt: string }> {
  const envelope = await encryptBackupPayload(payload, passphrase);
  const res = await githubFetch('https://api.github.com/gists', token, {
    method: 'POST',
    body: JSON.stringify({
      description: 'Meridian Personal Command Center — Zero-Knowledge E2EE Sync',
      public: false,
      files: {
        [SYNC_GIST_FILENAME]: {
          content: JSON.stringify(envelope, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error('Não foi possível criar o Gist privado. Confirme que o token possui escopo "gist".');
  }
  const created = (await res.json()) as { id: string; updated_at?: string };
  return {
    gistId: created.id,
    updatedAt: created.updated_at || new Date().toISOString(),
  };
}

/**
 * Conecta um dispositivo (PC ou celular) à sincronização criptografada.
 * - Se já existir Gist cifrado na conta GitHub, descriptografa com a Senha Mestre e mescla/restaura.
 * - Se for o primeiro dispositivo, cria um Gist privado cifrado.
 */
export async function connectCloudSync(
  rawToken: string,
  rawPassphrase: string
): Promise<{ username: string; pulledRemote: boolean }> {
  const token = rawToken.trim();
  const passphrase = rawPassphrase.trim();
  if (!token) throw new Error('Informe seu Personal Access Token do GitHub (escopo gist).');
  if (passphrase.length < 6) {
    throw new Error('Defina uma Senha Mestre de Sincronização com pelo menos 6 caracteres.');
  }

  const username = await verifyGithubToken(token);
  const existingGistId = await findExistingCommandCenterGist(token);
  const localPayload = await buildBackupPayload();
  const encSecrets = await encryptLocalSecrets({ token, passphrase });

  if (existingGistId) {
    const { payload: remotePayload, remoteUpdatedAt } = await fetchRemoteEncryptedPayload(
      existingGistId,
      token,
      passphrase
    );

    const localHas = hasMeaningfulLocalData(localPayload);
    const remoteHas = hasMeaningfulLocalData(remotePayload);

    if (remoteHas) {
      await applyImportedBackup(remotePayload, localHas ? 'merge' : 'replace');
    }

    const mergedPayload = await buildBackupPayload();
    const finalRemoteUpdatedAt = localHas
      ? await pushPayloadToGist(existingGistId, token, passphrase, mergedPayload)
      : remoteUpdatedAt;

    saveCloudSyncMeta({
      connected: true,
      username,
      gistId: existingGistId,
      lastSyncedAt: new Date().toISOString(),
      lastRemoteUpdatedAt: finalRemoteUpdatedAt,
      encSecrets,
    });
    touchLocalUpdatedAt();
    return { username, pulledRemote: remoteHas };
  }

  const created = await createPrivateSyncGist(token, passphrase, localPayload);
  saveCloudSyncMeta({
    connected: true,
    username,
    gistId: created.gistId,
    lastSyncedAt: new Date().toISOString(),
    lastRemoteUpdatedAt: created.updatedAt,
    encSecrets,
  });
  touchLocalUpdatedAt();
  return { username, pulledRemote: false };
}

/**
 * Envia o estado local criptografado para o Gist privado (protege contra sobrescrita vazia).
 */
export async function pushEncryptedSyncNow(): Promise<string> {
  const meta = loadCloudSyncMeta();
  if (!meta.connected || !meta.gistId || !meta.encSecrets) {
    throw new Error('Sincronização em nuvem não configurada.');
  }

  const { token, passphrase } = await decryptLocalSecrets(meta.encSecrets);
  const localPayload = await buildBackupPayload();

  // Verifica se houve atualização remota antes de sobrescrever
  const remote = await fetchRemoteEncryptedPayload(meta.gistId, token, passphrase);
  if (remote.remoteUpdatedAt !== meta.lastRemoteUpdatedAt && hasMeaningfulLocalData(remote.payload)) {
    // Mescla alterações remotas antes de reenviar
    await applyImportedBackup(remote.payload, 'merge');
  } else if (!hasMeaningfulLocalData(localPayload) && hasMeaningfulLocalData(remote.payload)) {
    // Proteção absoluta: dispositivo vazio nunca sobrescreve nuvem populada
    await applyImportedBackup(remote.payload, 'replace');
    const now = new Date().toISOString();
    saveCloudSyncMeta({ ...meta, lastSyncedAt: now, lastRemoteUpdatedAt: remote.remoteUpdatedAt });
    return now;
  }

  const latestPayload = await buildBackupPayload();
  const nextRemoteUpdatedAt = await pushPayloadToGist(meta.gistId, token, passphrase, latestPayload);
  const now = new Date().toISOString();
  saveCloudSyncMeta({
    ...meta,
    lastSyncedAt: now,
    lastRemoteUpdatedAt: nextRemoteUpdatedAt,
  });
  return now;
}

/**
 * Sincronização bidirecional (Pull + Merge + Push se necessário).
 */
export async function syncWithCloudNow(): Promise<{ updatedLocally: boolean; syncedAt: string }> {
  const meta = loadCloudSyncMeta();
  if (!meta.connected || !meta.gistId || !meta.encSecrets) {
    throw new Error('Sincronização em nuvem não configurada.');
  }

  const { token, passphrase } = await decryptLocalSecrets(meta.encSecrets);
  const localPayload = await buildBackupPayload();
  const remote = await fetchRemoteEncryptedPayload(meta.gistId, token, passphrase);

  const remoteChanged = remote.remoteUpdatedAt !== meta.lastRemoteUpdatedAt;
  const localHas = hasMeaningfulLocalData(localPayload);
  const remoteHas = hasMeaningfulLocalData(remote.payload);

  let updatedLocally = false;

  if (remoteHas && (!localHas || remoteChanged)) {
    await applyImportedBackup(remote.payload, localHas ? 'merge' : 'replace');
    updatedLocally = true;
  }

  const localUpdated = getLocalUpdatedAt();
  const shouldPush =
    localHas &&
    (!remoteHas ||
      (localUpdated && new Date(localUpdated).getTime() > new Date(remote.remoteUpdatedAt).getTime()));

  let finalRemoteUpdatedAt = remote.remoteUpdatedAt;
  if (shouldPush) {
    const mergedPayload = await buildBackupPayload();
    finalRemoteUpdatedAt = await pushPayloadToGist(meta.gistId, token, passphrase, mergedPayload);
  }

  const syncedAt = new Date().toISOString();
  saveCloudSyncMeta({
    ...meta,
    lastSyncedAt: syncedAt,
    lastRemoteUpdatedAt: finalRemoteUpdatedAt,
  });

  return { updatedLocally, syncedAt };
}
