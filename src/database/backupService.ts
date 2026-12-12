import {
  DEFAULT_APP_LINKS,
  DEFAULT_FINANCE_DATA,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_REMINDER_LISTS,
  DEFAULT_USER_PREFERENCES,
  OFFICIAL_CALENDAR_PDF_ID,
  getDb,
} from './db';
import { loadAllData } from './repositories';
import type {
  AcademicActivity,
  AcademicActivityStatus,
  AcademicActivityType,
  AcademicSubject,
  AppLink,
  CalendarEvent,
  CalendarEventCategory,
  FinanceData,
  FinanceExpense,
  FinanceIncomeConfig,
  FinanceStatusMap,
  MeridianBackupPayload,
  NotificationSettings,
  PriorityLevel,
  RecurrenceRule,
  Reminder,
  ReminderList,
  SerializedPdfDocument,
  StoredPdfDocument,
  UserPreferences,
} from './types';
import { decryptBackupEnvelope, encryptBackupPayload } from '../services/cryptoService';
import { isSafeHttpsUrl } from '../services/urlValidation';
import { getTodayStr, isValidDateStr, isValidTimeStr } from '../utils/dates';

export const MAX_BACKUP_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB (inclui PDF do calendário acadêmico)
const MAX_SYNC_PDF_BASE64_LEN = 12 * 1024 * 1024; // ~8 MB em binário

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function sanitizeSerializedPdf(raw: unknown): SerializedPdfDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const dataBase64 = typeof d.dataBase64 === 'string' ? d.dataBase64.trim() : '';
  if (!dataBase64 || dataBase64.length > MAX_SYNC_PDF_BASE64_LEN) return null;
  const filename = asCleanStr(d.filename, 260, 'calendario-academico.pdf');
  const sizeBytes = Number(d.sizeBytes);
  return {
    id: OFFICIAL_CALENDAR_PDF_ID,
    filename,
    mimeType: 'application/pdf',
    sizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? Math.trunc(sizeBytes) : Math.floor((dataBase64.length * 3) / 4),
    dataBase64,
    uploadedAt: asTimestamp(d.uploadedAt),
  };
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_PRIORITIES = new Set<PriorityLevel>(['Baixa', 'Normal', 'Alta']);
const VALID_RECURRENCES = new Set<RecurrenceRule>([
  'Nenhuma',
  'Diária',
  'Dias úteis',
  'Semanal',
  'Quinzenal',
  'Mensal',
  'Anual',
  'Personalizada',
]);
const VALID_ACTIVITY_TYPES = new Set<AcademicActivityType>([
  'Prova',
  'Trabalho',
  'Entrega',
  'Seminário',
  'Apresentação',
  'Leitura',
  'Atividade',
  'Aula',
  'Evento acadêmico',
  'Outro',
]);
const VALID_ACTIVITY_STATUSES = new Set<AcademicActivityStatus>([
  'Não iniciado',
  'Em andamento',
  'Concluído',
  'Entregue',
  'Cancelado',
]);
const VALID_EVENT_CATEGORIES = new Set<CalendarEventCategory>([
  'Pessoal',
  'Audiência',
  'Reunião',
  'Consulta',
  'Evento',
  'Outro',
]);

/**
 * Remove recursivamente chaves perigosas contra Prototype Pollution.
 */
export function stripDangerousKeys<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => stripDangerousKeys(item)) as unknown as T;
  }
  if (input !== null && typeof input === 'object') {
    const clean: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      clean[k] = stripDangerousKeys(v);
    }
    return Object.assign({}, clean) as T;
  }
  return input;
}

function asCleanStr(v: unknown, maxLen = 500, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  return v.trim().slice(0, maxLen);
}

function asTimestamp(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : Date.now();
}

function sanitizeReminder(raw: unknown): Reminder | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asCleanStr(r.id, 120);
  const title = asCleanStr(r.title, 200);
  if (!id || !title) return null;
  const date = isValidDateStr(r.date) ? r.date : '';
  const time = isValidTimeStr(r.time) ? r.time : '';
  const priority = VALID_PRIORITIES.has(r.priority as PriorityLevel) ? (r.priority as PriorityLevel) : 'Normal';
  const recurrence = VALID_RECURRENCES.has(r.recurrence as RecurrenceRule)
    ? (r.recurrence as RecurrenceRule)
    : 'Nenhuma';
  const rawDiaDoMes = Number(r.diaDoMes);
  const diaDoMes =
    Number.isInteger(rawDiaDoMes) && rawDiaDoMes >= 1 && rawDiaDoMes <= 31
      ? rawDiaDoMes
      : undefined;
  const diasSemanaRecorrentes = Array.isArray(r.diasSemanaRecorrentes)
    ? Array.from(
        new Set(
          r.diasSemanaRecorrentes
            .map((d) => Math.trunc(Number(d)))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      )
    : undefined;

  return {
    id,
    title,
    description: asCleanStr(r.description, 2000),
    date,
    time,
    priority,
    listId: asCleanStr(r.listId, 120, ''),
    recurrence,
    seriesId: asCleanStr(r.seriesId, 120) || undefined,
    occurrenceKey: asCleanStr(r.occurrenceKey, 240) || undefined,
    recurrenceConfig:
      r.recurrenceConfig && typeof r.recurrenceConfig === 'object'
        ? (r.recurrenceConfig as Reminder['recurrenceConfig'])
        : undefined,
    ...(diaDoMes ? { diaDoMes } : {}),
    ...(diasSemanaRecorrentes && diasSemanaRecorrentes.length > 0 ? { diasSemanaRecorrentes } : {}),
    ...(typeof r.recorrenteContinuo === 'boolean' ? { recorrenteContinuo: r.recorrenteContinuo } : {}),
    completed: Boolean(r.completed),
    completedAt: isValidDateStr(r.completedAt) ? r.completedAt : null,
    createdAt: asTimestamp(r.createdAt),
    updatedAt: asTimestamp(r.updatedAt),
    deletedAt:
      typeof r.deletedAt === 'number' && Number.isFinite(r.deletedAt) && r.deletedAt > 0
        ? Math.trunc(r.deletedAt)
        : null,
  };
}

function sanitizeReminderList(raw: unknown): ReminderList | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  const id = asCleanStr(l.id, 120);
  const name = asCleanStr(l.name, 80);
  if (!id || !name) return null;
  const VALID_COLORS = new Set(['graphite', 'slate', 'sage', 'amber', 'rose', 'plum']);
  return {
    id,
    name,
    color: VALID_COLORS.has(String(l.color)) ? (l.color as ReminderList['color']) : 'graphite',
    isDefault: Boolean(l.isDefault),
    updatedAt:
      typeof l.updatedAt === 'number' && Number.isFinite(l.updatedAt) && l.updatedAt > 0
        ? Math.trunc(l.updatedAt)
        : 0,
    deletedAt:
      typeof l.deletedAt === 'number' && Number.isFinite(l.deletedAt) && l.deletedAt > 0
        ? Math.trunc(l.deletedAt)
        : null,
  };
}

function sanitizeSubject(raw: unknown): AcademicSubject | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const id = asCleanStr(s.id, 120);
  const name = asCleanStr(s.name, 160);
  if (!id || !name) return null;
  return {
    id,
    name,
    professor: asCleanStr(s.professor, 120),
    classGroup: asCleanStr(s.classGroup, 80),
    schedule: asCleanStr(s.schedule, 120),
    semester: asCleanStr(s.semester, 40),
    notes: asCleanStr(s.notes, 2000),
    createdAt: asTimestamp(s.createdAt),
    updatedAt: asTimestamp(s.updatedAt),
  };
}

function sanitizeActivity(raw: unknown): AcademicActivity | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  const id = asCleanStr(a.id, 120);
  const title = asCleanStr(a.title, 200);
  const date = isValidDateStr(a.date) ? a.date : '';
  if (!id || !title || !date) return null;
  return {
    id,
    subjectId: asCleanStr(a.subjectId, 120),
    title,
    type: VALID_ACTIVITY_TYPES.has(a.type as AcademicActivityType) ? (a.type as AcademicActivityType) : 'Atividade',
    description: asCleanStr(a.description, 2000),
    date,
    time: isValidTimeStr(a.time) ? a.time : '',
    dueDate: isValidDateStr(a.dueDate) ? a.dueDate : date,
    priority: VALID_PRIORITIES.has(a.priority as PriorityLevel) ? (a.priority as PriorityLevel) : 'Normal',
    status: VALID_ACTIVITY_STATUSES.has(a.status as AcademicActivityStatus)
      ? (a.status as AcademicActivityStatus)
      : 'Não iniciado',
    notes: asCleanStr(a.notes, 2000),
    createdAt: asTimestamp(a.createdAt),
    updatedAt: asTimestamp(a.updatedAt),
  };
}

function sanitizeEvent(raw: unknown): CalendarEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const id = asCleanStr(e.id, 120);
  const title = asCleanStr(e.title, 200);
  const date = isValidDateStr(e.date) ? e.date : '';
  if (!id || !title || !date) return null;
  const allDay = Boolean(e.allDay);
  return {
    id,
    title,
    description: asCleanStr(e.description, 2000),
    date,
    startTime: allDay ? '' : isValidTimeStr(e.startTime) ? e.startTime : '09:00',
    endTime: allDay ? '' : isValidTimeStr(e.endTime) ? e.endTime : '',
    allDay,
    location: asCleanStr(e.location, 180),
    category: VALID_EVENT_CATEGORIES.has(e.category as CalendarEventCategory)
      ? (e.category as CalendarEventCategory)
      : 'Pessoal',
    notes: asCleanStr(e.notes, 2000),
    createdAt: asTimestamp(e.createdAt),
    updatedAt: asTimestamp(e.updatedAt),
  };
}

function sanitizeAppLink(raw: unknown, idx: number): AppLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as Record<string, unknown>;
  const id = asCleanStr(l.id, 120);
  const label = asCleanStr(l.label, 80);
  if (!id || !label) return null;
  const rawUrl = asCleanStr(l.url, 500);
  const safeUrl = rawUrl === '' ? '' : isSafeHttpsUrl(rawUrl) ? rawUrl : '';
  return {
    id,
    label,
    url: safeUrl,
    order: Number.isFinite(Number(l.order)) ? Math.trunc(Number(l.order)) : idx,
    visible: l.visible !== false,
    isSystem: Boolean(l.isSystem),
  };
}

function sanitizePreferences(raw: unknown): UserPreferences {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_USER_PREFERENCES };
  const p = raw as Record<string, unknown>;
  const assistantRaw = asCleanStr(p.assistantUrl, 500);
  const portalRaw = asCleanStr(p.academicPortalUrl, 500);
  const groqKeyRaw = asCleanStr(p.groqApiKey, 200);
  const geminiKeyRaw = asCleanStr(p.geminiApiKey, 200);
  const ttsExtraKeyRaw = asCleanStr(p.ttsExtraApiKey, 200);
  const ttsAzureRegionRaw = asCleanStr(p.ttsAzureRegion, 40, 'brazilsouth');
  // Por segurança, o hash do PIN não é importado silenciosamente sobre outro dispositivo
  return {
    assistantUrl: isSafeHttpsUrl(assistantRaw) ? assistantRaw : '',
    academicPortalUrl: isSafeHttpsUrl(portalRaw) ? portalRaw : '',
    privacyModeDefault: Boolean(p.privacyModeDefault),
    groqApiKey: groqKeyRaw,
    geminiApiKey: geminiKeyRaw,
    ttsExtraApiKey: ttsExtraKeyRaw,
    ttsAzureRegion: ttsAzureRegionRaw || 'brazilsouth',
    pinConfig: { ...DEFAULT_USER_PREFERENCES.pinConfig },
  };
}

function sanitizeNotificationSettings(raw: unknown): NotificationSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NOTIFICATION_SETTINGS };
  const n = raw as Record<string, unknown>;
  const lead = Number(n.leadMinutes);
  return {
    enabled: Boolean(n.enabled),
    leadMinutes: Number.isFinite(lead) && lead >= 5 && lead <= 120 ? Math.trunc(lead) : 15,
    alertAtTime: n.alertAtTime !== false,
    alertOneHourBefore: n.alertOneHourBefore !== false,
    alertOneDayBefore: n.alertOneDayBefore !== false,
    notifyAgenda: n.notifyAgenda !== false,
    notifyReminders: n.notifyReminders !== false,
    notifyAcademic: n.notifyAcademic !== false,
  };
}

export function sanitizeFinanceExpense(raw: unknown): FinanceExpense | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asCleanStr(r.id, 120);
  const nome = asCleanStr(r.nome, 160);
  const valor = Number(r.valor);
  if (!id || !nome || !Number.isFinite(valor) || valor < 0) return null;

  const tipo: 'fixo' | 'cartao' = r.tipo === 'cartao' ? 'cartao' : 'fixo';
  const responsavel: 'Igor' | 'Mãe' = r.responsavel === 'Mãe' ? 'Mãe' : 'Igor';
  const mesInicio =
    typeof r.mesInicio === 'string' && /^\d{4}-\d{2}$/.test(r.mesInicio)
      ? r.mesInicio
      : getTodayStr().slice(0, 7);
  const dia =
    r.diaVencimento != null && Number.isFinite(Number(r.diaVencimento))
      ? Math.min(31, Math.max(1, Math.trunc(Number(r.diaVencimento))))
      : null;

  return {
    id,
    nome,
    categoria: asCleanStr(r.categoria, 60) || 'Outros',
    valor: Math.round(valor * 100) / 100,
    diaVencimento: dia,
    responsavel,
    tipo,
    recorrente: Boolean(r.recorrente),
    parcelaInicial: Math.max(1, Math.trunc(Number(r.parcelaInicial) || 1)),
    totalParcelas: Math.max(0, Math.trunc(Number(r.totalParcelas) || 0)),
    mesInicio,
    mesesExcluidos: Array.isArray(r.mesesExcluidos)
      ? r.mesesExcluidos.filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
      : [],
    mesFim: typeof r.mesFim === 'string' && /^\d{4}-\d{2}$/.test(r.mesFim) ? r.mesFim : null,
  };
}

export function sanitizeFinanceIncomeConfig(raw: unknown): FinanceIncomeConfig {
  const safe: FinanceIncomeConfig = {
    defaults: { salario: 0, extra: 0 },
    overrides: {},
  };
  if (!raw || typeof raw !== 'object') return safe;
  const obj = raw as Record<string, unknown>;
  const defs = obj.defaults as Record<string, unknown> | undefined;
  if (defs && typeof defs === 'object') {
    const sal = Number(defs.salario);
    const ext = Number(defs.extra);
    if (Number.isFinite(sal) && sal >= 0) safe.defaults.salario = Math.round(sal * 100) / 100;
    if (Number.isFinite(ext) && ext >= 0) safe.defaults.extra = Math.round(ext * 100) / 100;
  }

  if (obj.overrides && typeof obj.overrides === 'object') {
    for (const [monthKey, entry] of Object.entries(obj.overrides as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(monthKey) || !/^\d{4}-\d{2}$/.test(monthKey) || !entry || typeof entry !== 'object') {
        continue;
      }
      const e = entry as Record<string, unknown>;
      const cleanEntry: Partial<{ salario: number; extra: number }> = {};
      if (typeof e.salario === 'number' && Number.isFinite(e.salario) && e.salario >= 0) {
        cleanEntry.salario = Math.round(e.salario * 100) / 100;
      }
      if (typeof e.extra === 'number' && Number.isFinite(e.extra) && e.extra >= 0) {
        cleanEntry.extra = Math.round(e.extra * 100) / 100;
      }
      if (Object.keys(cleanEntry).length > 0) {
        safe.overrides[monthKey] = cleanEntry;
      }
    }
  }
  return safe;
}

export function sanitizeFinanceStatuses(raw: unknown): FinanceStatusMap {
  const out: FinanceStatusMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!FORBIDDEN_KEYS.has(k) && k.startsWith('status_') && (v === 'pago' || v === 'pendente')) {
      out[k] = v;
    }
  }
  return out;
}

export function sanitizeFinanceData(raw: unknown): FinanceData {
  if (!raw || typeof raw !== 'object') {
    return {
      expenses: [],
      incomeConfig: { defaults: { ...DEFAULT_FINANCE_DATA.incomeConfig.defaults }, overrides: {} },
      statuses: {},
      saldoEmConta: 0,
      receivables: [],
    };
  }
  const f = raw as Record<string, unknown>;
  const expenses = Array.isArray(f.expenses)
    ? f.expenses.map(sanitizeFinanceExpense).filter((x): x is FinanceExpense => x !== null)
    : [];
  const receivables = Array.isArray(f.receivables)
    ? f.receivables
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => ({
          id: asCleanStr(r.id, 120) || `rec_${Date.now()}`,
          nome: asCleanStr(r.nome, 120) || 'Pessoa',
          valorTotal: Math.max(0, Number(r.valorTotal) || 0),
          valorRestante: Math.max(0, Number(r.valorRestante) || 0),
          observacao: asCleanStr(r.observacao, 300),
          data: isValidDateStr(r.data) ? r.data : getTodayStr(),
          status: (r.status === 'recebido' ? 'recebido' : 'pendente') as 'pendente' | 'recebido',
          updatedAt: Number(r.updatedAt) || Date.now(),
        }))
    : [];
  return {
    expenses,
    incomeConfig: sanitizeFinanceIncomeConfig(f.incomeConfig),
    statuses: sanitizeFinanceStatuses(f.statuses),
    saldoEmConta: Number.isFinite(Number(f.saldoEmConta))
      ? Number(Number(f.saldoEmConta).toFixed(2))
      : 0,
    receivables,
  };
}

export function validateAndSanitizeBackup(rawInput: unknown): MeridianBackupPayload {
  const safe = stripDangerousKeys(rawInput);
  if (!safe || typeof safe !== 'object') {
    throw new Error('Estrutura de backup inválida.');
  }

  const root = safe as Record<string, unknown>;
  if (root.app !== 'MERIDIAN_COMMAND_CENTER' || root.version !== 1 || !root.data || typeof root.data !== 'object') {
    throw new Error('Arquivo incompatível. Utilize um backup exportado pela Meridian (versão 1).');
  }

  const data = root.data as Record<string, unknown>;
  const reminders = Array.isArray(data.reminders)
    ? data.reminders.map(sanitizeReminder).filter((x): x is Reminder => x !== null)
    : [];
  const reminderLists = Array.isArray(data.reminderLists)
    ? data.reminderLists.map(sanitizeReminderList).filter((x): x is ReminderList => x !== null)
    : [...DEFAULT_REMINDER_LISTS];
  const academicSubjects = Array.isArray(data.academicSubjects)
    ? data.academicSubjects.map(sanitizeSubject).filter((x): x is AcademicSubject => x !== null)
    : [];
  const academicActivities = Array.isArray(data.academicActivities)
    ? data.academicActivities.map(sanitizeActivity).filter((x): x is AcademicActivity => x !== null)
    : [];
  const calendarEvents = Array.isArray(data.calendarEvents)
    ? data.calendarEvents.map(sanitizeEvent).filter((x): x is CalendarEvent => x !== null)
    : [];
  const appLinks = Array.isArray(data.appLinks)
    ? data.appLinks.map((item, i) => sanitizeAppLink(item, i)).filter((x): x is AppLink => x !== null)
    : [...DEFAULT_APP_LINKS];

  return {
    app: 'MERIDIAN_COMMAND_CENTER',
    version: 1,
    exportedAt: typeof root.exportedAt === 'string' ? root.exportedAt : new Date().toISOString(),
    data: {
      reminders,
      reminderLists: reminderLists.length > 0 ? reminderLists : [...DEFAULT_REMINDER_LISTS],
      academicSubjects,
      academicActivities,
      calendarEvents,
      appLinks: appLinks.length > 0 ? appLinks : [...DEFAULT_APP_LINKS],
      userPreferences: sanitizePreferences(data.userPreferences),
      notificationSettings: sanitizeNotificationSettings(data.notificationSettings),
      finance: sanitizeFinanceData(data.finance),
      officialCalendarPdf:
        data.officialCalendarPdf === undefined
          ? undefined
          : sanitizeSerializedPdf(data.officialCalendarPdf),
      trips: Array.isArray(data.trips) ? (data.trips as MeridianBackupPayload['data']['trips']) : undefined,
    },
  };
}

export async function buildBackupPayload(options?: {
  includeDeleted?: boolean;
}): Promise<MeridianBackupPayload> {
  const snapshot = await loadAllData({ includeDeleted: options?.includeDeleted ?? true });
  // Remove hash/salt do PIN local da exportação por segurança
  const sanitizedPrefs: UserPreferences = {
    ...snapshot.userPreferences,
    pinConfig: { ...DEFAULT_USER_PREFERENCES.pinConfig },
  };

  const serializedPdf: SerializedPdfDocument | null = snapshot.officialCalendarPdf
    ? {
        id: snapshot.officialCalendarPdf.id || OFFICIAL_CALENDAR_PDF_ID,
        filename: snapshot.officialCalendarPdf.filename,
        mimeType: 'application/pdf',
        sizeBytes: snapshot.officialCalendarPdf.sizeBytes,
        dataBase64: arrayBufferToBase64(snapshot.officialCalendarPdf.data),
        uploadedAt: snapshot.officialCalendarPdf.uploadedAt,
        ...(snapshot.officialCalendarPdf.extractedText
          ? { extractedText: snapshot.officialCalendarPdf.extractedText }
          : {}),
      }
    : null;

  return {
    app: 'MERIDIAN_COMMAND_CENTER',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      reminders: snapshot.reminders,
      reminderLists: snapshot.reminderLists,
      academicSubjects: snapshot.academicSubjects,
      academicActivities: snapshot.academicActivities,
      calendarEvents: snapshot.calendarEvents,
      appLinks: snapshot.appLinks,
      userPreferences: sanitizedPrefs,
      notificationSettings: snapshot.notificationSettings,
      finance: snapshot.finance,
      officialCalendarPdf: serializedPdf,
      trips: snapshot.trips,
    },
  };
}

export function triggerFileDownload(content: string, filename: string, mimeType = 'application/json'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportStandardJsonBackup(prefix = 'meridian-backup'): Promise<string> {
  const payload = await buildBackupPayload();
  const filename = `${prefix}-${getTodayStr()}.json`;
  triggerFileDownload(JSON.stringify(payload, null, 2), filename, 'application/json');
  return filename;
}

export async function exportEncryptedMeridianBackup(password: string): Promise<string> {
  const payload = await buildBackupPayload();
  const envelope = await encryptBackupPayload(payload, password);
  const filename = `meridian-backup-${getTodayStr()}.meridian`;
  triggerFileDownload(JSON.stringify(envelope, null, 2), filename, 'application/octet-stream');
  return filename;
}

export interface ParsedBackupPreview {
  payload: MeridianBackupPayload;
  encrypted: boolean;
  counts: {
    reminders: number;
    academicSubjects: number;
    academicActivities: number;
    calendarEvents: number;
    appLinks: number;
    financeExpenses: number;
  };
}

export async function parseBackupFile(file: File, password?: string): Promise<ParsedBackupPreview> {
  if (file.size > MAX_BACKUP_SIZE_BYTES) {
    throw new Error('Arquivo excede o limite máximo de segurança de 5 MB.');
  }

  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('O arquivo selecionado não contém JSON válido.');
  }

  const clean = stripDangerousKeys(parsed) as Record<string, unknown>;
  const isEncrypted = clean && clean.format === 'meridian-encrypted-v1';

  let rawPayload: unknown = clean;
  if (isEncrypted) {
    if (!password) {
      throw new Error('PASSWORD_REQUIRED');
    }
    rawPayload = await decryptBackupEnvelope(clean, password);
  }

  const validated = validateAndSanitizeBackup(rawPayload);

  return {
    payload: validated,
    encrypted: Boolean(isEncrypted),
    counts: {
      reminders: validated.data.reminders.length,
      academicSubjects: validated.data.academicSubjects.length,
      academicActivities: validated.data.academicActivities.length,
      calendarEvents: validated.data.calendarEvents.length,
      appLinks: validated.data.appLinks.length,
      financeExpenses: validated.data.finance.expenses.length,
    },
  };
}

export async function applyImportedBackup(
  payload: MeridianBackupPayload,
  mode: 'merge' | 'replace',
  options?: { downloadSafetyBackup?: boolean }
): Promise<void> {
  if (mode === 'replace' && options?.downloadSafetyBackup === true) {
    // Backup automático de segurança apenas quando acionado manualmente na importação de arquivo
    await exportStandardJsonBackup('meridian-seguranca-pre-substituicao');
  }

  const db = await getDb();
  const currentPrefsRow = await db.get('userPreferences', 'preferences');
  const currentPrefs = (currentPrefsRow?.value as UserPreferences) || DEFAULT_USER_PREFERENCES;

  const tx = db.transaction(
    [
      'reminders',
      'reminderLists',
      'academicSubjects',
      'academicActivities',
      'academicDocuments',
      'calendarEvents',
      'appLinks',
      'userPreferences',
      'notificationSettings',
      'financeStore',
      'viagens',
    ],
    'readwrite'
  );

  if (mode === 'replace') {
    await tx.objectStore('reminders').clear();
    await tx.objectStore('reminderLists').clear();
    await tx.objectStore('academicSubjects').clear();
    await tx.objectStore('academicActivities').clear();
    await tx.objectStore('calendarEvents').clear();
    await tx.objectStore('appLinks').clear();
  }

  if (mode === 'replace') {
    for (const list of payload.data.reminderLists) {
      await tx.objectStore('reminderLists').put(list);
    }
    for (const rem of payload.data.reminders) {
      await tx.objectStore('reminders').put(rem);
    }
  } else {
    // Merge Last-Write-Wins com respeito a deletedAt (jamais ressuscita excluídos)
    const getVer = (x: { updatedAt?: number; deletedAt?: number | null }) =>
      Math.max(Number(x.updatedAt) || 0, Number(x.deletedAt) || 0);

    for (const list of payload.data.reminderLists) {
      const existing = await tx.objectStore('reminderLists').get(list.id);
      if (!existing || getVer(list) >= getVer(existing)) {
        await tx.objectStore('reminderLists').put(list);
      }
    }
    for (const rem of payload.data.reminders) {
      const existing = await tx.objectStore('reminders').get(rem.id);
      if (!existing || getVer(rem) >= getVer(existing)) {
        await tx.objectStore('reminders').put(rem);
      }
    }
  }
  for (const subj of payload.data.academicSubjects) {
    await tx.objectStore('academicSubjects').put(subj);
  }
  for (const act of payload.data.academicActivities) {
    await tx.objectStore('academicActivities').put(act);
  }
  for (const evt of payload.data.calendarEvents) {
    await tx.objectStore('calendarEvents').put(evt);
  }
  for (const link of payload.data.appLinks) {
    await tx.objectStore('appLinks').put(link);
  }

  if (Array.isArray(payload.data.trips)) {
    if (mode === 'replace') {
      await tx.objectStore('viagens').clear();
    }
    for (const trip of payload.data.trips) {
      if (trip && typeof trip.id === 'string' && trip.id) {
        await tx.objectStore('viagens').put(trip);
      }
    }
  }

  // Restaura ou remove o PDF do Calendário Acadêmico sincronizado na nuvem
  if (payload.data.officialCalendarPdf) {
    try {
      const pdfRec: StoredPdfDocument = {
        id: OFFICIAL_CALENDAR_PDF_ID,
        filename: payload.data.officialCalendarPdf.filename,
        mimeType: 'application/pdf',
        sizeBytes: payload.data.officialCalendarPdf.sizeBytes,
        data: base64ToArrayBuffer(payload.data.officialCalendarPdf.dataBase64),
        uploadedAt: payload.data.officialCalendarPdf.uploadedAt,
        ...(payload.data.officialCalendarPdf.extractedText
          ? { extractedText: payload.data.officialCalendarPdf.extractedText }
          : {}),
      };
      await tx.objectStore('academicDocuments').put(pdfRec);
    } catch {
      // ignora caso o base64 esteja corrompido
    }
  } else if (mode === 'replace' && payload.data.officialCalendarPdf === null) {
    await tx.objectStore('academicDocuments').delete(OFFICIAL_CALENDAR_PDF_ID);
  }

  // Mescla ou substitui dados financeiros no IndexedDB
  const existingFinRow = await tx.objectStore('financeStore').get('state');
  const existingFin = sanitizeFinanceData(existingFinRow?.value);
  const incomingFin = sanitizeFinanceData(payload.data.finance);

  let nextFinance: FinanceData;
  if (mode === 'replace') {
    nextFinance = incomingFin;
  } else {
    const expMap = new Map<string, FinanceExpense>();
    for (const e of existingFin.expenses) expMap.set(e.id, e);
    for (const e of incomingFin.expenses) expMap.set(e.id, e);
    nextFinance = {
      expenses: Array.from(expMap.values()),
      incomeConfig: {
        defaults: {
          salario: incomingFin.incomeConfig.defaults.salario || existingFin.incomeConfig.defaults.salario,
          extra: incomingFin.incomeConfig.defaults.extra || existingFin.incomeConfig.defaults.extra,
        },
        overrides: {
          ...existingFin.incomeConfig.overrides,
          ...incomingFin.incomeConfig.overrides,
        },
      },
      statuses: {
        ...existingFin.statuses,
        ...incomingFin.statuses,
      },
      saldoEmConta:
        incomingFin.saldoEmConta !== undefined ? incomingFin.saldoEmConta : existingFin.saldoEmConta || 0,
      receivables: (() => {
        const recMap = new Map<string, NonNullable<FinanceData['receivables']>[number]>();
        for (const r of existingFin.receivables || []) recMap.set(r.id, r);
        for (const r of incomingFin.receivables || []) {
          const prev = recMap.get(r.id);
          if (!prev || (r.updatedAt || 0) >= (prev.updatedAt || 0)) recMap.set(r.id, r);
        }
        return Array.from(recMap.values());
      })(),
    };
  }
  await tx.objectStore('financeStore').put({ key: 'state', value: nextFinance });

  // Preserva o PIN local configurado no dispositivo atual durante importação
  const nextPrefs: UserPreferences = {
    assistantUrl: payload.data.userPreferences.assistantUrl || currentPrefs.assistantUrl,
    academicPortalUrl: payload.data.userPreferences.academicPortalUrl || currentPrefs.academicPortalUrl,
    privacyModeDefault:
      mode === 'replace'
        ? payload.data.userPreferences.privacyModeDefault
        : currentPrefs.privacyModeDefault,
    groqApiKey:
      typeof payload.data.userPreferences.groqApiKey === 'string' &&
      payload.data.userPreferences.groqApiKey.trim().length > 0
        ? payload.data.userPreferences.groqApiKey.trim()
        : currentPrefs.groqApiKey || '',
    geminiApiKey:
      typeof payload.data.userPreferences.geminiApiKey === 'string' &&
      payload.data.userPreferences.geminiApiKey.trim().length > 0
        ? payload.data.userPreferences.geminiApiKey.trim()
        : currentPrefs.geminiApiKey || '',
    ttsExtraApiKey:
      typeof payload.data.userPreferences.ttsExtraApiKey === 'string' &&
      payload.data.userPreferences.ttsExtraApiKey.trim().length > 0
        ? payload.data.userPreferences.ttsExtraApiKey.trim()
        : currentPrefs.ttsExtraApiKey || '',
    ttsAzureRegion:
      payload.data.userPreferences.ttsAzureRegion || currentPrefs.ttsAzureRegion || 'brazilsouth',
    pinConfig: currentPrefs.pinConfig,
  };
  await tx.objectStore('userPreferences').put({ key: 'preferences', value: nextPrefs });

  if (mode === 'replace') {
    await tx.objectStore('notificationSettings').put({
      key: 'settings',
      value: payload.data.notificationSettings,
    });
  }

  await tx.done;
}

/* ==================== IMPORTAÇÃO DO SISTEMA FINANCEIRO ANTIGO ==================== */

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function decryptLegacyFinanceEnvelope(
  parsed: Record<string, unknown>,
  token: string
): Promise<Record<string, unknown>> {
  if (parsed.format !== 'meridian-e2ee-v1') {
    return parsed;
  }
  if (!crypto?.subtle) {
    throw new Error('Web Crypto API indisponível para descriptografar o Gist antigo.');
  }
  const salt = base64ToUint8(String(parsed.salt || ''));
  const iv = base64ToUint8(String(parsed.iv || ''));
  const ciphertext = base64ToUint8(String(parsed.ciphertext || ''));
  const iterations = Number(parsed.iterations) || 210000;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(token.trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      aesKey,
      ciphertext as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
  } catch {
    throw new Error(
      'Não foi possível descriptografar o Gist antigo. Verifique se o token do GitHub é o mesmo utilizado no app anterior.'
    );
  }
}

export async function applyLegacyFinanceData(
  incoming: FinanceData,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ expensesCount: number; statusesCount: number }> {
  const db = await getDb();
  const existingRow = await db.get('financeStore', 'state');
  const existing = sanitizeFinanceData(existingRow?.value);

  let next: FinanceData;
  if (mode === 'replace') {
    next = incoming;
  } else {
    const expMap = new Map<string, FinanceExpense>();
    for (const e of existing.expenses) expMap.set(e.id, e);
    for (const e of incoming.expenses) expMap.set(e.id, e);
    next = {
      expenses: Array.from(expMap.values()),
      incomeConfig: {
        defaults: {
          salario: incoming.incomeConfig.defaults.salario || existing.incomeConfig.defaults.salario,
          extra: incoming.incomeConfig.defaults.extra || existing.incomeConfig.defaults.extra,
        },
        overrides: {
          ...existing.incomeConfig.overrides,
          ...incoming.incomeConfig.overrides,
        },
      },
      statuses: {
        ...existing.statuses,
        ...incoming.statuses,
      },
    };
  }

  await db.put('financeStore', { key: 'state', value: next });
  return {
    expensesCount: incoming.expenses.length,
    statusesCount: Object.keys(incoming.statuses).length,
  };
}

/**
 * Importa um arquivo JSON exportado pelo aplicativo financeiro anterior.
 */
export async function importLegacyFinanceJsonFile(
  file: File,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ expensesCount: number; statusesCount: number; referenceMonth: string | null }> {
  if (file.size > MAX_BACKUP_SIZE_BYTES) {
    throw new Error('Arquivo excede o limite de segurança de 5 MB.');
  }
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('O arquivo selecionado não contém JSON válido.');
  }

  const clean = stripDangerousKeys(parsed) as Record<string, unknown>;
  if (!clean || !Array.isArray(clean.expenses)) {
    throw new Error('Arquivo incompatível. Selecione um JSON financeiro válido.');
  }

  const sanitized = sanitizeFinanceData(clean);
  const res = await applyLegacyFinanceData(sanitized, mode);
  const referenceMonth =
    (typeof clean.referenceMonth === 'string' && /^\d{4}-\d{2}$/.test(clean.referenceMonth)
      ? clean.referenceMonth
      : sanitized.expenses[0]?.mesInicio) || null;
  return { ...res, referenceMonth };
}

/**
 * Busca e importa diretamente o Gist privado do sistema financeiro anterior
 * (arquivo `grana-sync.json`, cifrado com `meridian-e2ee-v1` ou JSON simples).
 */
export async function importLegacyFinanceFromGist(
  rawToken: string,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ expensesCount: number; statusesCount: number }> {
  const token = rawToken.trim();
  if (!token) {
    throw new Error('Informe o Personal Access Token do GitHub (escopo gist) utilizado no app antigo.');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
  };

  let targetGistId: string | null = null;
  for (let page = 1; page <= 3; page += 1) {
    const res = await fetch(`https://api.github.com/gists?per_page=100&page=${page}`, {
      headers,
      cache: 'no-store',
    });
    if (res.status === 401) throw new Error('Token do GitHub inválido ou expirado.');
    if (!res.ok) throw new Error(`Erro ao consultar Gists no GitHub (${res.status}).`);

    const gists = (await res.json()) as Array<{ id: string; files?: Record<string, unknown> }>;
    const match = gists.find(
      (g) => g.files && Object.prototype.hasOwnProperty.call(g.files, 'grana-sync.json')
    );
    if (match) {
      targetGistId = match.id;
      break;
    }
    if (gists.length < 100) break;
  }

  if (!targetGistId) {
    throw new Error('Nenhum Gist privado do sistema financeiro antigo foi encontrado nesta conta GitHub.');
  }

  const gistRes = await fetch(`https://api.github.com/gists/${targetGistId}`, {
    headers,
    cache: 'no-store',
  });
  if (!gistRes.ok) {
    throw new Error('Não foi possível baixar o conteúdo do Gist antigo.');
  }

  const gist = (await gistRes.json()) as {
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = gist.files?.['grana-sync.json'];
  if (!file) {
    throw new Error('Arquivo de dados financeiros não encontrado no Gist.');
  }

  let content = file.content || '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    if (rawRes.ok) content = await rawRes.text();
  }

  const parsed = stripDangerousKeys(JSON.parse(content)) as Record<string, unknown>;
  const decrypted = await decryptLegacyFinanceEnvelope(parsed, token);
  if (!Array.isArray(decrypted.expenses)) {
    throw new Error('Conteúdo do Gist antigo não contém lançamentos financeiros válidos.');
  }

  const sanitized = sanitizeFinanceData(decrypted);
  return applyLegacyFinanceData(sanitized, mode);
}
