import { openDB } from 'idb';
import {
  applyImportedBackup,
  applyLegacyFinanceData,
  buildBackupPayload,
  sanitizeFinanceData,
  stripDangerousKeys,
  validateAndSanitizeBackup,
} from '../database/backupService';
import { deduplicateReminderClones, TOMBSTONE_TTL_MS } from '../database/repositories';
import type { MeridianBackupPayload } from '../database/types';

/**
 * Nuvem Unificada da Meridian — Custo R$ 0,00 (GitHub Gist Privado + AES-256-GCM).
 *
 * Mesmo mecanismo validado do aplicativo financeiro original, agora unificando
 * toda a Central de Comando (Finanças, Faculdade, Lembretes, Agenda e Configurações):
 * - Autenticação simplificada com 1 único GitHub Personal Access Token (escopo `gist`).
 * - Todo o banco local é criptografado no navegador (PBKDF2-SHA256 210.000 iterações + AES-256-GCM)
 *   ANTES de ser enviado ao Gist privado (`meridian-command-center-sync.json`).
 * - O token jamais é salvo em texto plano: fica protegido por uma CryptoKey AES-GCM
 *   não-exportável armazenada no IndexedDB (`MeridianKeystore`).
 * - Merge inteligente por ID/timestamp e proteção contra sobrescrita por dispositivo vazio.
 */

const CLOUD_META_KEY = 'meridian_cc_cloud_meta_v2';
const LEGACY_CLOUD_META_KEY = 'meridian_cc_cloud_meta_v1';
const LOCAL_UPDATED_AT_KEY = 'meridian_cc_local_updated_at_v1';
const KEYSTORE_DB = 'MeridianKeystore';
const KEYSTORE_STORE = 'keys';
const DEVICE_KEY_ID = 'sync_device_key_v1';

export const SYNC_GIST_FILENAME = 'meridian-command-center-sync.json';
export const LEGACY_FINANCE_GIST_FILENAME = 'grana-sync.json';
export const E2EE_FORMAT = 'meridian-e2ee-v1';
const PBKDF2_ITERATIONS = 210000;
const GITHUB_API = 'https://api.github.com';

export const GITHUB_TOKEN_CREATE_URL =
  'https://github.com/settings/tokens/new?description=Meridian%20Sync&scopes=gist';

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
  encToken: EncryptedSecretBlob | null;
}

interface E2eeEnvelope {
  format: typeof E2EE_FORMAT;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  updatedAt: string;
  salt: string;
  iv: string;
  ciphertext: string;
}

function ensureWebCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      'Web Crypto API indisponível. Use HTTPS ou localhost para sincronização criptografada.'
    );
  }
  return globalThis.crypto;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let s = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    s += String.fromCharCode(...chunk);
  }
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveAesKeyFromToken(
  token: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const cryptoApi = ensureWebCrypto();
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    new TextEncoder().encode(token.trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return cryptoApi.subtle.deriveKey(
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

export async function encryptPayloadWithToken(
  payload: unknown,
  token: string,
  updatedAt?: string
): Promise<E2eeEnvelope> {
  const cryptoApi = ensureWebCrypto();
  const salt = cryptoApi.getRandomValues(new Uint8Array(16));
  const iv = cryptoApi.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKeyFromToken(token, salt, PBKDF2_ITERATIONS);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuffer = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plainBytes
  );

  return {
    format: E2EE_FORMAT,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    updatedAt: updatedAt || new Date().toISOString(),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptPayloadWithToken<T = Record<string, unknown>>(
  parsed: Record<string, unknown>,
  token: string
): Promise<{ payload: T; wasEncrypted: boolean }> {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Conteúdo de sincronização inválido.');
  }

  if (parsed.format !== E2EE_FORMAT) {
    return { payload: parsed as T, wasEncrypted: false };
  }

  const cryptoApi = ensureWebCrypto();
  const salt = base64ToBytes(String(parsed.salt || ''));
  const iv = base64ToBytes(String(parsed.iv || ''));
  const ciphertext = base64ToBytes(String(parsed.ciphertext || ''));
  const iterations = Number(parsed.iterations) || PBKDF2_ITERATIONS;

  try {
    const key = await deriveAesKeyFromToken(token, salt, iterations);
    const plainBuffer = await cryptoApi.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    const decoded = new TextDecoder().decode(plainBuffer);
    return {
      payload: stripDangerousKeys(JSON.parse(decoded)) as T,
      wasEncrypted: true,
    };
  } catch {
    throw new Error(
      'Não foi possível descriptografar os dados na nuvem. Confirme se está usando a mesma chave do GitHub.'
    );
  }
}

/* ==================== KEYSTORE LOCAL (TOKEN CIFRADO) ==================== */

async function getOrCreateDeviceKey(): Promise<CryptoKey> {
  const cryptoApi = ensureWebCrypto();
  const db = await openDB(KEYSTORE_DB, 1, {
    upgrade(upgradeDb) {
      if (!upgradeDb.objectStoreNames.contains(KEYSTORE_STORE)) {
        upgradeDb.createObjectStore(KEYSTORE_STORE);
      }
    },
  });

  const existing = (await db.get(KEYSTORE_STORE, DEVICE_KEY_ID)) as CryptoKey | undefined;
  if (existing) return existing;

  const key = await cryptoApi.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  await db.put(KEYSTORE_STORE, key, DEVICE_KEY_ID);
  return key;
}

async function encryptLocalToken(token: string): Promise<EncryptedSecretBlob> {
  const cryptoApi = ensureWebCrypto();
  const key = await getOrCreateDeviceKey();
  const iv = cryptoApi.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(token.trim());
  const encrypted = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded
  );
  return {
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptLocalToken(blob: EncryptedSecretBlob): Promise<string> {
  const cryptoApi = ensureWebCrypto();
  const key = await getOrCreateDeviceKey();
  const iv = base64ToBytes(blob.iv);
  const data = base64ToBytes(blob.data);
  const plain = await cryptoApi.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    data as BufferSource
  );
  return new TextDecoder().decode(plain).trim();
}

let hasPendingLocalChanges = false;
let syncPromiseChain: Promise<unknown> = Promise.resolve();

function enqueueSyncTask<T>(fn: () => Promise<T>): Promise<T> {
  const next = syncPromiseChain.then(fn, fn);
  syncPromiseChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function touchLocalUpdatedAt(isoString?: string): string {
  const now = isoString || new Date().toISOString();
  hasPendingLocalChanges = true;
  try {
    localStorage.setItem(LOCAL_UPDATED_AT_KEY, now);
  } catch {
    // ignore
  }
  return now;
}

export function clearPendingLocalChanges(): void {
  hasPendingLocalChanges = false;
}

export function getLocalUpdatedAt(): string {
  try {
    return localStorage.getItem(LOCAL_UPDATED_AT_KEY) || '';
  } catch {
    return '';
  }
}

export function loadCloudSyncMeta(): CloudSyncMeta {
  const empty: CloudSyncMeta = {
    connected: false,
    username: '',
    gistId: '',
    lastSyncedAt: null,
    lastRemoteUpdatedAt: null,
    encToken: null,
  };
  try {
    const raw = localStorage.getItem(CLOUD_META_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<CloudSyncMeta>;
    return {
      connected: Boolean(parsed.connected && parsed.gistId && parsed.encToken),
      username: parsed.username || '',
      gistId: parsed.gistId || '',
      lastSyncedAt: parsed.lastSyncedAt || null,
      lastRemoteUpdatedAt: parsed.lastRemoteUpdatedAt || null,
      encToken: parsed.encToken || null,
    };
  } catch {
    return empty;
  }
}

function saveCloudSyncMeta(meta: CloudSyncMeta): void {
  try {
    localStorage.setItem(CLOUD_META_KEY, JSON.stringify(meta));
    localStorage.removeItem(LEGACY_CLOUD_META_KEY);
  } catch {
    // ignore
  }
}

export function disconnectCloudSync(): void {
  try {
    localStorage.removeItem(CLOUD_META_KEY);
    localStorage.removeItem(LEGACY_CLOUD_META_KEY);
  } catch {
    // ignore
  }
}

/* ==================== GITHUB GIST API ==================== */

async function githubFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.trim()}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new Error('Token do GitHub inválido ou expirado.');
  }
  if (res.status === 403) {
    throw new Error('Token sem permissão "gist" ou limite da API do GitHub atingido.');
  }
  return res;
}

async function verifyGithubToken(token: string): Promise<string> {
  const res = await githubFetch(`${GITHUB_API}/user`, token);
  if (!res.ok) {
    throw new Error('Não foi possível validar sua chave do GitHub.');
  }
  const json = (await res.json()) as { login?: string };
  if (!json.login) throw new Error('Conta GitHub não identificada.');
  return json.login;
}

async function findAllGistsByFilename(token: string, filename: string): Promise<string[]> {
  const matches: Array<{ id: string; updatedAt: number }> = [];
  for (let page = 1; page <= 3; page += 1) {
    const res = await githubFetch(`${GITHUB_API}/gists?per_page=100&page=${page}`, token);
    if (!res.ok) break;
    const gists = (await res.json()) as Array<{
      id: string;
      updated_at?: string;
      files?: Record<string, unknown>;
    }>;
    for (const g of gists) {
      if (g.files && Object.prototype.hasOwnProperty.call(g.files, filename)) {
        matches.push({ id: g.id, updatedAt: Date.parse(g.updated_at || '') || 0 });
      }
    }
    if (gists.length < 100) break;
  }
  matches.sort((a, b) => b.updatedAt - a.updatedAt);
  return matches.map((m) => m.id);
}

async function findGistByFilename(token: string, filename: string): Promise<string | null> {
  const all = await findAllGistsByFilename(token, filename);
  return all[0] || null;
}

class GistNotFoundError extends Error {
  constructor() {
    super('Gist não encontrado no GitHub.');
    this.name = 'GistNotFoundError';
  }
}

async function readGistFileText(
  gistId: string,
  filename: string,
  token: string
): Promise<{ content: string; updatedAt: string }> {
  const res = await githubFetch(`${GITHUB_API}/gists/${gistId}`, token);
  if (res.status === 404) {
    throw new GistNotFoundError();
  }
  if (!res.ok) {
    throw new Error('Não foi possível ler o Gist privado na nuvem.');
  }
  const gist = (await res.json()) as {
    updated_at?: string;
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = gist.files?.[filename];
  if (!file) {
    throw new Error(`Arquivo ${filename} não encontrado no Gist.`);
  }
  let content = file.content || '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    if (!rawRes.ok) throw new Error('Falha ao baixar o conteúdo completo do Gist.');
    content = await rawRes.text();
  }
  return {
    content,
    updatedAt: gist.updated_at || new Date().toISOString(),
  };
}

export function hasMeaningfulData(payload: MeridianBackupPayload | null | undefined): boolean {
  if (!payload?.data) return false;
  const fin = payload.data.finance;
  const hasFinance =
    Boolean(fin) &&
    (fin.expenses.length > 0 ||
      fin.incomeConfig.defaults.salario > 0 ||
      fin.incomeConfig.defaults.extra > 0 ||
      Object.keys(fin.statuses).length > 0 ||
      (Number(fin.saldoEmConta) || 0) !== 0 ||
      (fin.receivables?.length || 0) > 0);
  return (
    hasFinance ||
    payload.data.reminders.length > 0 ||
    payload.data.reminderLists.length > 0 ||
    payload.data.academicSubjects.length > 0 ||
    payload.data.academicActivities.length > 0 ||
    payload.data.calendarEvents.length > 0
  );
}

/**
 * Mescla segura entre estado local e remoto (preserva edições feitas no PC e no celular sem perda).
 */
export function mergeMeridianPayloads(
  local: MeridianBackupPayload,
  remote: MeridianBackupPayload
): MeridianBackupPayload {
  const localTs = Date.parse(local.exportedAt || '') || 0;
  const remoteTs = Date.parse(remote.exportedAt || '') || 0;
  const newer = localTs >= remoteTs ? local : remote;
  const older = localTs >= remoteTs ? remote : local;

  const nowMs = Date.now();
  const getVersionTs = (item: { updatedAt?: number; deletedAt?: number | null }): number =>
    Math.max(Number(item.updatedAt) || 0, Number(item.deletedAt) || 0);

  const mergeVersionedById = <
    T extends { id: string; updatedAt?: number; deletedAt?: number | null },
  >(
    a: T[],
    b: T[]
  ): T[] => {
    const map = new Map<string, T>();
    for (const item of a) {
      if (!item?.id) continue;
      const existing = map.get(item.id);
      if (!existing || getVersionTs(item) >= getVersionTs(existing)) {
        map.set(item.id, item);
      }
    }
    for (const item of b) {
      if (!item?.id) continue;
      const existing = map.get(item.id);
      if (!existing) {
        map.set(item.id, item);
      } else {
        const itemTs = getVersionTs(item);
        const existingTs = getVersionTs(existing);
        if (itemTs > existingTs || (itemTs === existingTs && Boolean(item.deletedAt))) {
          map.set(item.id, item);
        }
      }
    }
    return Array.from(map.values()).filter(
      (item) => !(item.deletedAt && nowMs - item.deletedAt > TOMBSTONE_TTL_MS)
    );
  };

  const mergeById = <T extends { id: string; updatedAt?: number }>(a: T[], b: T[]): T[] => {
    const map = new Map<string, T>();
    for (const item of a) map.set(item.id, item);
    for (const item of b) {
      const existing = map.get(item.id);
      if (!existing || (item.updatedAt || 0) >= (existing.updatedAt || 0)) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  };

  const mergeSimpleById = <T extends { id: string }>(oldList: T[], newList: T[]): T[] => {
    const map = new Map<string, T>();
    for (const item of oldList) map.set(item.id, item);
    for (const item of newList) map.set(item.id, item);
    return Array.from(map.values());
  };

  const mergedRemindersRaw = mergeVersionedById(older.data.reminders, newer.data.reminders);
  const { reminders: mergedReminders } = deduplicateReminderClones(mergedRemindersRaw, nowMs);
  const mergedReminderLists = mergeVersionedById(
    older.data.reminderLists,
    newer.data.reminderLists
  );

  const mergedFinance = {
    expenses: mergeSimpleById(older.data.finance.expenses, newer.data.finance.expenses),
    incomeConfig: {
      defaults: {
        salario:
          newer.data.finance.incomeConfig.defaults.salario ||
          older.data.finance.incomeConfig.defaults.salario,
        extra:
          newer.data.finance.incomeConfig.defaults.extra ||
          older.data.finance.incomeConfig.defaults.extra,
      },
      overrides: {
        ...older.data.finance.incomeConfig.overrides,
        ...newer.data.finance.incomeConfig.overrides,
      },
    },
    statuses: {
      ...older.data.finance.statuses,
      ...newer.data.finance.statuses,
    },
    saldoEmConta:
      newer.data.finance.saldoEmConta !== undefined
        ? newer.data.finance.saldoEmConta
        : older.data.finance.saldoEmConta || 0,
    receivables: mergeById(
      older.data.finance.receivables || [],
      newer.data.finance.receivables || []
    ),
  };

  // Mescla inteligente do PDF do Calendário Acadêmico (PC ↔ Celular)
  const newerPdf = newer.data.officialCalendarPdf;
  const olderPdf = older.data.officialCalendarPdf;
  let mergedPdf = newerPdf ?? olderPdf ?? null;
  if (newerPdf && olderPdf) {
    mergedPdf = (newerPdf.uploadedAt || 0) >= (olderPdf.uploadedAt || 0) ? newerPdf : olderPdf;
  } else if (newerPdf === null && olderPdf) {
    const newerExportTs = Date.parse(newer.exportedAt || '') || 0;
    mergedPdf = newerExportTs > (olderPdf.uploadedAt || 0) ? null : olderPdf;
  }

  return {
    app: 'MERIDIAN_COMMAND_CENTER',
    version: 1,
    exportedAt: new Date(Math.max(localTs, remoteTs, Date.now())).toISOString(),
    data: {
      reminders: mergedReminders,
      reminderLists: mergedReminderLists,
      academicSubjects: mergeById(older.data.academicSubjects, newer.data.academicSubjects),
      academicActivities: mergeById(older.data.academicActivities, newer.data.academicActivities),
      calendarEvents: mergeById(older.data.calendarEvents, newer.data.calendarEvents),
      appLinks: mergeSimpleById(older.data.appLinks, newer.data.appLinks).map((l, idx) => ({
        ...l,
        order: idx,
      })),
      userPreferences: {
        ...older.data.userPreferences,
        ...newer.data.userPreferences,
      },
      notificationSettings: {
        ...older.data.notificationSettings,
        ...newer.data.notificationSettings,
      },
      finance: mergedFinance,
      officialCalendarPdf: mergedPdf,
      trips: mergeById(older.data.trips || [], newer.data.trips || []),
    },
  };
}

async function pullUnifiedGist(
  gistId: string,
  token: string
): Promise<{ payload: MeridianBackupPayload; remoteUpdatedAt: string; wasEncrypted: boolean }> {
  const { content, updatedAt } = await readGistFileText(gistId, SYNC_GIST_FILENAME, token);
  const parsed = stripDangerousKeys(JSON.parse(content)) as Record<string, unknown>;
  const { payload: decrypted, wasEncrypted } = await decryptPayloadWithToken<unknown>(parsed, token);
  const validated = validateAndSanitizeBackup(decrypted);
  return {
    payload: validated,
    remoteUpdatedAt: updatedAt,
    wasEncrypted,
  };
}

async function pushUnifiedGist(
  gistId: string,
  token: string,
  payload: MeridianBackupPayload
): Promise<string> {
  const envelope = await encryptPayloadWithToken(payload, token, payload.exportedAt);
  const res = await githubFetch(`${GITHUB_API}/gists/${gistId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({
      description: 'Meridian — Sincronização Unificada Criptografada (PC ↔ Celular)',
      files: {
        [SYNC_GIST_FILENAME]: {
          content: JSON.stringify(envelope, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Falha ao enviar dados criptografados para a nuvem (${res.status}).`);
  }
  const updated = (await res.json()) as { updated_at?: string };
  return updated.updated_at || new Date().toISOString();
}

async function createUnifiedGist(
  token: string,
  payload: MeridianBackupPayload
): Promise<{ gistId: string; remoteUpdatedAt: string }> {
  const envelope = await encryptPayloadWithToken(payload, token, payload.exportedAt);
  const res = await githubFetch(`${GITHUB_API}/gists`, token, {
    method: 'POST',
    body: JSON.stringify({
      description: 'Meridian — Sincronização Unificada Criptografada (PC ↔ Celular)',
      public: false,
      files: {
        [SYNC_GIST_FILENAME]: {
          content: JSON.stringify(envelope, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(
      'Não foi possível criar o Gist privado. Confirme se a chave possui a permissão "gist".'
    );
  }
  const created = (await res.json()) as { id: string; updated_at?: string };
  return {
    gistId: created.id,
    remoteUpdatedAt: created.updated_at || new Date().toISOString(),
  };
}

/* ==================== API PÚBLICA DE SINCRONIZAÇÃO ==================== */

/**
 * Conecta a Meridian (PC ou celular) usando apenas o GitHub Personal Access Token (escopo gist).
 * - Se existir Gist compatível com a chave atual, sincroniza/mescla normalmente.
 * - Se não existir Gist ou se algum Gist antigo tiver sido cifrado com outra chave (ou startFresh=true),
 *   NÃO trava com erro de descriptografia: cria automaticamente um novo Gist privado dedicado
 *   cifrado em AES-256-GCM com a chave atual e envia os dados locais imediatamente.
 */
export async function connectCloudSync(
  rawToken: string,
  options?: { startFresh?: boolean }
): Promise<{
  username: string;
  action: 'pulled' | 'merged' | 'created' | 'pushed' | 'created_fresh';
  hasLegacyFinanceGist: boolean;
  replacedIncompatibleGist: boolean;
}> {
  const token = rawToken.trim();
  if (!token) {
    throw new Error('Cole sua chave do GitHub com permissão "gist".');
  }

  const username = await verifyGithubToken(token);
  const [candidateGistIds, legacyFinanceGistId, localPayload, encToken] = await Promise.all([
    options?.startFresh
      ? Promise.resolve<string[]>([])
      : findAllGistsByFilename(token, SYNC_GIST_FILENAME),
    findGistByFilename(token, LEGACY_FINANCE_GIST_FILENAME),
    buildBackupPayload(),
    encryptLocalToken(token),
  ]);

  let compatibleGistId: string | null = null;
  let compatibleRemote: {
    payload: MeridianBackupPayload;
    remoteUpdatedAt: string;
    wasEncrypted: boolean;
  } | null = null;
  let sawIncompatibleGist = false;

  for (const candidateId of candidateGistIds) {
    try {
      const pulled = await pullUnifiedGist(candidateId, token);
      compatibleGistId = candidateId;
      compatibleRemote = pulled;
      break;
    } catch {
      // Gist antigo cifrado com outro token/formato — ignora sem travar e tenta o próximo
      sawIncompatibleGist = true;
    }
  }

  if (compatibleGistId && compatibleRemote) {
    const { payload: remotePayload, remoteUpdatedAt, wasEncrypted } = compatibleRemote;
    const localHas = hasMeaningfulData(localPayload);
    const remoteHas = hasMeaningfulData(remotePayload);

    let action: 'pulled' | 'merged' | 'pushed' = 'pulled';
    let finalRemoteUpdatedAt = remoteUpdatedAt;

    if (remoteHas && !localHas) {
      await applyImportedBackup(remotePayload, 'replace', { downloadSafetyBackup: false });
      action = 'pulled';
      if (!wasEncrypted) {
        finalRemoteUpdatedAt = await pushUnifiedGist(compatibleGistId, token, remotePayload);
      }
    } else if (!remoteHas && localHas) {
      finalRemoteUpdatedAt = await pushUnifiedGist(compatibleGistId, token, localPayload);
      action = 'pushed';
    } else if (remoteHas && localHas) {
      const merged = mergeMeridianPayloads(localPayload, remotePayload);
      await applyImportedBackup(merged, 'replace', { downloadSafetyBackup: false });
      finalRemoteUpdatedAt = await pushUnifiedGist(compatibleGistId, token, merged);
      action = 'merged';
    } else {
      finalRemoteUpdatedAt = await pushUnifiedGist(compatibleGistId, token, localPayload);
      action = 'pushed';
    }

    saveCloudSyncMeta({
      connected: true,
      username,
      gistId: compatibleGistId,
      lastSyncedAt: new Date().toISOString(),
      lastRemoteUpdatedAt: finalRemoteUpdatedAt,
      encToken,
    });
    touchLocalUpdatedAt();

    return {
      username,
      action,
      hasLegacyFinanceGist: Boolean(legacyFinanceGistId),
      replacedIncompatibleGist: false,
    };
  }

  // Nenhum Gist compatível encontrado (ou usuário pediu nuvem limpa): cria novo Gist cifrado imediatamente
  const created = await createUnifiedGist(token, localPayload);
  saveCloudSyncMeta({
    connected: true,
    username,
    gistId: created.gistId,
    lastSyncedAt: new Date().toISOString(),
    lastRemoteUpdatedAt: created.remoteUpdatedAt,
    encToken,
  });
  touchLocalUpdatedAt();

  return {
    username,
    action: sawIncompatibleGist || options?.startFresh ? 'created_fresh' : 'created',
    hasLegacyFinanceGist: Boolean(legacyFinanceGistId),
    replacedIncompatibleGist: sawIncompatibleGist,
  };
}

/**
 * Envia imediatamente as alterações locais cifradas para a nuvem.
 * Se o Gist conectado tiver sido excluído no GitHub (404), recria automaticamente um novo Gist cifrado.
 */
export async function pushEncryptedSyncNow(): Promise<{ syncedAt: string; updatedLocally: boolean }> {
  return enqueueSyncTask(async () => {
    const meta = loadCloudSyncMeta();
    if (!meta.connected || !meta.gistId || !meta.encToken) {
      throw new Error('Nuvem não conectada.');
    }

    const token = await decryptLocalToken(meta.encToken);
    const localPayload = await buildBackupPayload({ includeDeleted: true });

    let remote: {
      payload: MeridianBackupPayload;
      remoteUpdatedAt: string;
      wasEncrypted: boolean;
    } | null = null;

    try {
      remote = await pullUnifiedGist(meta.gistId, token);
    } catch (err) {
      if (err instanceof GistNotFoundError) {
        const recreated = await createUnifiedGist(token, localPayload);
        const syncedAt = new Date().toISOString();
        saveCloudSyncMeta({
          ...meta,
          gistId: recreated.gistId,
          lastSyncedAt: syncedAt,
          lastRemoteUpdatedAt: recreated.remoteUpdatedAt,
        });
        hasPendingLocalChanges = false;
        return { syncedAt, updatedLocally: false };
      }
      throw err;
    }

    const localHas = hasMeaningfulData(localPayload);
    const remoteHas = hasMeaningfulData(remote.payload);
    let updatedLocally = false;

    if (remoteHas && !localHas) {
      await applyImportedBackup(remote.payload, 'replace', { downloadSafetyBackup: false });
      const syncedAt = new Date().toISOString();
      saveCloudSyncMeta({
        ...meta,
        lastSyncedAt: syncedAt,
        lastRemoteUpdatedAt: remote.remoteUpdatedAt,
      });
      hasPendingLocalChanges = false;
      return { syncedAt, updatedLocally: true };
    }

    // Sempre faz merge Last-Write-Wins com tombstones antes de gravar e enviar ao Gist
    let payloadToPush = localPayload;
    if (remoteHas) {
      payloadToPush = mergeMeridianPayloads(localPayload, remote.payload);
      await applyImportedBackup(payloadToPush, 'replace', { downloadSafetyBackup: false });
      updatedLocally = true;
    }

    const nextRemoteUpdatedAt = await pushUnifiedGist(meta.gistId, token, payloadToPush);
    const syncedAt = new Date().toISOString();
    saveCloudSyncMeta({
      ...meta,
      lastSyncedAt: syncedAt,
      lastRemoteUpdatedAt: nextRemoteUpdatedAt,
    });
    hasPendingLocalChanges = false;

    return { syncedAt, updatedLocally };
  });
}

/**
 * Sincronização bidirecional inteligente (fila sequencial sem race condition).
 */
export async function syncWithCloudNow(): Promise<{ updatedLocally: boolean; syncedAt: string }> {
  return enqueueSyncTask(async () => {
    const meta = loadCloudSyncMeta();
    if (!meta.connected || !meta.gistId || !meta.encToken) {
      throw new Error('Nuvem não conectada.');
    }

    const token = await decryptLocalToken(meta.encToken);
    const localPayload = await buildBackupPayload({ includeDeleted: true });

    let remote: {
      payload: MeridianBackupPayload;
      remoteUpdatedAt: string;
      wasEncrypted: boolean;
    };

    try {
      remote = await pullUnifiedGist(meta.gistId, token);
    } catch (err) {
      if (err instanceof GistNotFoundError) {
        const recreated = await createUnifiedGist(token, localPayload);
        const syncedAt = new Date().toISOString();
        saveCloudSyncMeta({
          ...meta,
          gistId: recreated.gistId,
          lastSyncedAt: syncedAt,
          lastRemoteUpdatedAt: recreated.remoteUpdatedAt,
        });
        hasPendingLocalChanges = false;
        return { updatedLocally: false, syncedAt };
      }
      throw err;
    }

    const localHas = hasMeaningfulData(localPayload);
    const remoteHas = hasMeaningfulData(remote.payload);
    const remoteChanged = Boolean(
      meta.lastRemoteUpdatedAt && remote.remoteUpdatedAt !== meta.lastRemoteUpdatedAt
    );
    const missingPdfLocally = Boolean(
      remote.payload.data.officialCalendarPdf && !localPayload.data.officialCalendarPdf
    );
    const localTime = Date.parse(getLocalUpdatedAt() || '') || 0;
    const remoteTime = Date.parse(remote.remoteUpdatedAt || '') || 0;

    let updatedLocally = false;
    let finalRemoteUpdatedAt = remote.remoteUpdatedAt;

    if (remoteHas && !localHas && !hasPendingLocalChanges) {
      await applyImportedBackup(remote.payload, 'replace', { downloadSafetyBackup: false });
      updatedLocally = true;
      touchLocalUpdatedAt(remote.remoteUpdatedAt);
      hasPendingLocalChanges = false;
    } else if (
      hasPendingLocalChanges ||
      (remoteHas && (remoteChanged || remoteTime > localTime || missingPdfLocally))
    ) {
      const merged =
        localHas && remoteHas
          ? mergeMeridianPayloads(localPayload, remote.payload)
          : localHas
            ? localPayload
            : remote.payload;
      await applyImportedBackup(merged, 'replace', { downloadSafetyBackup: false });
      updatedLocally = true;
      if (hasPendingLocalChanges || (localHas && localTime > 0)) {
        finalRemoteUpdatedAt = await pushUnifiedGist(meta.gistId, token, merged);
      }
      touchLocalUpdatedAt(finalRemoteUpdatedAt);
      hasPendingLocalChanges = false;
    } else if (localHas && (!remoteHas || localTime > remoteTime || !remote.wasEncrypted)) {
      finalRemoteUpdatedAt = await pushUnifiedGist(meta.gistId, token, localPayload);
      hasPendingLocalChanges = false;
    }

    const syncedAt = new Date().toISOString();
    saveCloudSyncMeta({
      ...meta,
      lastSyncedAt: syncedAt,
      lastRemoteUpdatedAt: finalRemoteUpdatedAt,
    });

    return { updatedLocally, syncedAt };
  });
}

/**
 * Importa e migra 100% dos dados do aplicativo financeiro antigo (`grana-sync.json`)
 * usando o token já conectado na nuvem da Meridian (1 clique!) ou um token informado manualmente.
 */
export async function migrateLegacyFinanceFromCloud(
  manualToken?: string,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ expensesCount: number; statusesCount: number; salarioDefault: number }> {
  let token = (manualToken || '').trim();
  if (!token) {
    const meta = loadCloudSyncMeta();
    if (!meta.connected || !meta.encToken) {
      throw new Error(
        'Conecte sua nuvem do GitHub primeiro ou informe sua chave do GitHub (escopo gist).'
      );
    }
    token = await decryptLocalToken(meta.encToken);
  }

  const legacyGistId = await findGistByFilename(token, LEGACY_FINANCE_GIST_FILENAME);
  if (!legacyGistId) {
    throw new Error(
      'Nenhum histórico financeiro antigo (grana-sync.json) foi encontrado nesta conta GitHub.'
    );
  }

  const { content } = await readGistFileText(legacyGistId, LEGACY_FINANCE_GIST_FILENAME, token);
  const parsed = stripDangerousKeys(JSON.parse(content)) as Record<string, unknown>;
  const { payload: decrypted } = await decryptPayloadWithToken<Record<string, unknown>>(
    parsed,
    token
  );

  if (!decrypted || !Array.isArray(decrypted.expenses)) {
    throw new Error('O Gist financeiro antigo não contém lançamentos válidos.');
  }

  const sanitized = sanitizeFinanceData(decrypted);
  const res = await applyLegacyFinanceData(sanitized, mode);
  touchLocalUpdatedAt();

  return {
    expensesCount: res.expensesCount,
    statusesCount: res.statusesCount,
    salarioDefault: sanitized.incomeConfig.defaults.salario,
  };
}
