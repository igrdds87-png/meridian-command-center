import {
  DEFAULT_FINANCE_DATA,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  OFFICIAL_CALENDAR_PDF_ID,
  ensureInitialStores,
  generateId,
  getDb,
} from './db';
import type {
  AcademicActivity,
  AcademicSubject,
  AppLink,
  CalendarEvent,
  FinanceData,
  ListAccentColor,
  NotificationSettings,
  Reminder,
  ReminderList,
  StoredPdfDocument,
  Trip,
  UserPreferences,
} from './types';
import { computeNextRecurrenceDate, getTodayStr, normalizeRecurrenceConfig } from '../utils/dates';
import { extractTextFromPdfRecord } from '../services/engine/pdfTextExtractor';

export interface MeridianSnapshot {
  reminders: Reminder[];
  reminderLists: ReminderList[];
  academicSubjects: AcademicSubject[];
  academicActivities: AcademicActivity[];
  officialCalendarPdf: StoredPdfDocument | null;
  calendarEvents: CalendarEvent[];
  appLinks: AppLink[];
  userPreferences: UserPreferences;
  notificationSettings: NotificationSettings;
  finance: FinanceData;
  trips: Trip[];
}

export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias
export const REMINDER_DEDUP_WINDOW_MS = 5_000; // 5 segundos

function normalizeDedupKey(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getVersionTimestamp(item: { updatedAt?: number; deletedAt?: number | null }): number {
  return Math.max(Number(item.updatedAt) || 0, Number(item.deletedAt) || 0);
}

function dedupeVersionedById<T extends { id: string; updatedAt?: number; deletedAt?: number | null }>(
  items: T[]
): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    if (!item || !item.id) continue;
    const prev = map.get(item.id);
    if (!prev || getVersionTimestamp(item) >= getVersionTimestamp(prev)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

export function deduplicateReminderClones(
  reminders: Reminder[],
  now: number = Date.now()
): { reminders: Reminder[]; tombstonedClones: Reminder[] } {
  const byId = dedupeVersionedById(reminders);
  const active = byId
    .filter((r) => !r.deletedAt)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const deleted = byId.filter((r) => Boolean(r.deletedAt));

  const keptActive: Reminder[] = [];
  const tombstonedClones: Reminder[] = [];

  for (const rem of active) {
    const titleKey = normalizeDedupKey(rem.title);
    const descKey = normalizeDedupKey(rem.description);
    const duplicateOf = keptActive.find(
      (existing) =>
        !!rem.occurrenceKey && existing.occurrenceKey === rem.occurrenceKey &&
        normalizeDedupKey(existing.title) === titleKey &&
        existing.listId === rem.listId &&
        (existing.date || '') === (rem.date || '') &&
        (existing.recurrence || 'Nenhuma') === (rem.recurrence || 'Nenhuma') &&
        normalizeDedupKey(existing.description) === descKey &&
        Math.abs((rem.createdAt || 0) - (existing.createdAt || 0)) <= REMINDER_DEDUP_WINDOW_MS
    );

    if (duplicateOf) {
      tombstonedClones.push({
        ...rem,
        deletedAt: now,
        updatedAt: now,
      });
    } else {
      keptActive.push(rem);
    }
  }

  return {
    reminders: [...keptActive, ...deleted, ...tombstonedClones],
    tombstonedClones,
  };
}

export async function loadAllData(options?: {
  includeDeleted?: boolean;
  readOnly?: boolean;
}): Promise<MeridianSnapshot> {
  if (!options?.readOnly) await ensureInitialStores();
  const db = await getDb();
  const now = Date.now();

  const [
    rawReminders,
    rawReminderLists,
    academicSubjects,
    academicActivities,
    officialCalendarPdf,
    calendarEvents,
    appLinks,
    prefRow,
    notifRow,
    financeRow,
    trips,
  ] = await Promise.all([
    db.getAll('reminders'),
    db.getAll('reminderLists'),
    db.getAll('academicSubjects'),
    db.getAll('academicActivities'),
    db.get('academicDocuments', OFFICIAL_CALENDAR_PDF_ID),
    db.getAll('calendarEvents'),
    db.getAll('appLinks'),
    db.get('userPreferences', 'preferences'),
    db.get('notificationSettings', 'settings'),
    db.get('financeStore', 'state'),
    db.getAll('viagens'),
  ]);

  // Limpa clones perfeitos criados em <5s pelo bug anterior e pruna tombstones > 30 dias
  const { reminders: dedupedReminders, tombstonedClones } = deduplicateReminderClones(
    rawReminders,
    now
  );
  const expiredRemIds = dedupedReminders
    .filter((r) => r.deletedAt && now - r.deletedAt > TOMBSTONE_TTL_MS)
    .map((r) => r.id);
  const dedupedLists = dedupeVersionedById(rawReminderLists);
  const expiredListIds = dedupedLists
    .filter((l) => l.deletedAt && now - l.deletedAt > TOMBSTONE_TTL_MS)
    .map((l) => l.id);

  if (!options?.readOnly && (tombstonedClones.length > 0 || expiredRemIds.length > 0 || expiredListIds.length > 0)) {
    const cleanupTx = db.transaction(['reminders', 'reminderLists'], 'readwrite');
    for (const clone of tombstonedClones) {
      await cleanupTx.objectStore('reminders').put(clone);
    }
    for (const id of expiredRemIds) {
      await cleanupTx.objectStore('reminders').delete(id);
    }
    for (const id of expiredListIds) {
      await cleanupTx.objectStore('reminderLists').delete(id);
    }
    await cleanupTx.done;
  }

  const expiredRemSet = new Set(expiredRemIds);
  const expiredListSet = new Set(expiredListIds);
  const allReminders = dedupedReminders.filter((r) => !expiredRemSet.has(r.id));
  const allLists = dedupedLists.filter((l) => !expiredListSet.has(l.id));

  const includeDeleted = Boolean(options?.includeDeleted);
  const reminders = includeDeleted ? allReminders : allReminders.filter((r) => !r.deletedAt);
  const reminderLists = includeDeleted ? allLists : allLists.filter((l) => !l.deletedAt);

  const mergedPrefs: UserPreferences = {
    ...DEFAULT_USER_PREFERENCES,
    ...((prefRow?.value as Partial<UserPreferences>) || {}),
    pinConfig: { ...DEFAULT_USER_PREFERENCES.pinConfig },
  };

  const mergedNotif: NotificationSettings = {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...((notifRow?.value as Partial<NotificationSettings>) || {}),
  };

  const mergedFinance = normalizeFinance(financeRow?.value);

  return {
    reminders,
    reminderLists,
    academicSubjects,
    academicActivities,
    officialCalendarPdf: officialCalendarPdf || null,
    calendarEvents,
    appLinks: appLinks.sort((a, b) => a.order - b.order),
    userPreferences: mergedPrefs,
    notificationSettings: mergedNotif,
    finance: mergedFinance || DEFAULT_FINANCE_DATA,
    trips: (trips || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
  };
}

export async function saveTrip(trip: Trip): Promise<void> {
  const db = await getDb();
  await db.put('viagens', { ...trip, updatedAt: Date.now() });
}

export async function deleteTrip(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('viagens', id);
}

/* ==================== LEMBRETES ==================== */

export async function saveReminder(
  input: Omit<Reminder, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: number }
): Promise<Reminder> {
  const db = await getDb();
  const now = Date.now();

  // Guarda de idempotência (5 segundos): bloqueia duplicação por clique duplo / re-render / IA
  if (!input.id) {
    const existingAll = await db.getAll('reminders');
    const titleKey = normalizeDedupKey(input.title);
    const duplicate = existingAll.find(
      (r) =>
        !r.deletedAt &&
        !!input.occurrenceKey && r.occurrenceKey === input.occurrenceKey &&
        normalizeDedupKey(r.title) === titleKey &&
        r.listId === input.listId &&
        (r.date || '') === (input.date || '') &&
        now - (r.createdAt || 0) <= REMINDER_DEDUP_WINDOW_MS
    );
    if (duplicate) {
      return duplicate;
    }
  }

  const uniqueId =
    input.id ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `rem_${crypto.randomUUID()}`
      : generateId('rem'));

  const record: Reminder = {
    ...input,
    id: uniqueId,
    createdAt: input.createdAt || now,
    updatedAt: now,
    deletedAt: input.deletedAt ?? null,
  };
  await db.put('reminders', record);
  return record;
}

export async function toggleReminderCompleted(reminder: Reminder): Promise<{ updated: Reminder; spawned?: Reminder }> {
  const db = await getDb();
  const now = Date.now();
  const nextCompleted = !reminder.completed;

  const updated: Reminder = {
    ...reminder,
    completed: nextCompleted,
    completedAt: nextCompleted ? getTodayStr() : null,
    updatedAt: now,
  };

  let spawned: Reminder | undefined;
  const hasRecurrence =
    (reminder.recurrenceConfig && reminder.recurrenceConfig.frequency !== 'none') ||
    reminder.recurrence !== 'Nenhuma';

  if (nextCompleted && hasRecurrence) {
    const cfg = reminder.recurrenceConfig;
    const baseDate = cfg?.anchor === 'completion' ? getTodayStr() : reminder.date || getTodayStr();
    const anchored = { ...normalizeRecurrenceConfig(reminder.recurrence,cfg), dayOfMonth:cfg?.dayOfMonth || +(reminder.date || baseDate).slice(-2) };
    let nextDate = computeNextRecurrenceDate(baseDate, reminder.recurrence, anchored);
    let skipped = 0;
    while (nextDate && (cfg?.exceptions?.includes(nextDate) || (cfg?.startDate && nextDate < cfg.startDate)) && skipped++ < 500)
      nextDate = computeNextRecurrenceDate(nextDate, reminder.recurrence, anchored);
    if (skipped >= 500 || (nextDate && cfg?.endDate && nextDate > cfg.endDate)) nextDate = null;
    if (nextDate) {
      spawned = {
        ...reminder,
        id: generateId('rem'),
        date: nextDate,
        completed: false,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
        recurrenceConfig: anchored,
        seriesId: reminder.seriesId || reminder.id,
        occurrenceKey: (reminder.seriesId || reminder.id) + ':' + nextDate + ':' + reminder.time,
      };
    }
  }

  const tx = db.transaction('reminders', 'readwrite');
  const current = await tx.store.get(reminder.id);
  if (!current || current.updatedAt !== reminder.updatedAt || current.completed !== reminder.completed) {
    tx.abort(); throw new Error('O lembrete mudou. Consulte novamente.');
  }
  await tx.store.put(updated);
  if (spawned) {
    const occurrences=await tx.store.getAll();
    if(occurrences.some(r=>!r.deletedAt&&r.occurrenceKey===spawned!.occurrenceKey))spawned=undefined;
    else await tx.store.put(spawned);
  }
  await tx.done;
  return { updated, spawned };
}

export async function deleteReminder(id: string): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const existing = await db.get('reminders', id);
  if (existing) {
    await db.put('reminders', {
      ...existing,
      deletedAt: now,
      updatedAt: now,
    });
  }
}

export async function saveReminderList(
  name: string,
  color: ListAccentColor = 'graphite',
  id?: string
): Promise<ReminderList> {
  const db = await getDb();
  const now = Date.now();
  const trimmed = name.trim();

  if (!id) {
    const allLists = await db.getAll('reminderLists');
    const nameKey = normalizeDedupKey(trimmed);
    const activeMatch = allLists.find(
      (l) => !l.deletedAt && normalizeDedupKey(l.name) === nameKey
    );
    if (activeMatch) {
      return activeMatch;
    }
  }

  const existing = id ? await db.get('reminderLists', id) : undefined;
  const uniqueId =
    id ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `list_${crypto.randomUUID()}`
      : generateId('list'));

  const record: ReminderList = {
    id: uniqueId,
    name: trimmed,
    color,
    isDefault: existing?.isDefault || false,
    updatedAt: now,
    deletedAt: null,
  };
  await db.put('reminderLists', record);
  return record;
}

export async function deleteReminderList(id: string): Promise<number> {
  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(['reminderLists', 'reminders'], 'readwrite');
  const allRem = await tx.objectStore('reminders').getAll();
  let deletedReminders = 0;

  for (const r of allRem) {
    if (r.listId === id && !r.deletedAt) {
      await tx.objectStore('reminders').put({
        ...r,
        deletedAt: now,
        updatedAt: now,
      });
      deletedReminders += 1;
    }
  }

  const existingList = await tx.objectStore('reminderLists').get(id);
  if (existingList) {
    await tx.objectStore('reminderLists').put({
      ...existingList,
      deletedAt: now,
      updatedAt: now,
    });
  }
  await tx.done;
  return deletedReminders;
}

/* ==================== FACULDADE & PDF ==================== */

export async function saveAcademicSubject(
  input: Omit<AcademicSubject, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: number }
): Promise<AcademicSubject> {
  const db = await getDb();
  const now = Date.now();
  const record: AcademicSubject = {
    ...input,
    id: input.id || generateId('subj'),
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
  await db.put('academicSubjects', record);
  return record;
}

export async function deleteAcademicSubject(
  subjectId: string,
  mode: 'keep_activities' | 'delete_activities'
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['academicSubjects', 'academicActivities'], 'readwrite');
  const activities = await tx.objectStore('academicActivities').getAll();

  for (const act of activities) {
    if (act.subjectId === subjectId) {
      if (mode === 'delete_activities') {
        await tx.objectStore('academicActivities').delete(act.id);
      } else {
        await tx.objectStore('academicActivities').put({
          ...act,
          subjectId: '',
          updatedAt: Date.now(),
        });
      }
    }
  }

  await tx.objectStore('academicSubjects').delete(subjectId);
  await tx.done;
}

export async function saveAcademicActivity(
  input: Omit<AcademicActivity, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: number }
): Promise<AcademicActivity> {
  const db = await getDb();
  const now = Date.now();
  const record: AcademicActivity = {
    ...input,
    id: input.id || generateId('act'),
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
  await db.put('academicActivities', record);
  return record;
}

export async function deleteAcademicActivity(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('academicActivities', id);
}

const MAX_PDF_BYTES = 8 * 1024 * 1024; // 8 MB (compatível com sincronização criptografada na nuvem)

export async function saveOfficialCalendarPdf(file: File): Promise<StoredPdfDocument> {
  if (file.size > MAX_PDF_BYTES) {
    throw new Error('O PDF excede o limite de 8 MB para sincronização na nuvem.');
  }
  const buffer = await file.arrayBuffer();
  const header = new Uint8Array(buffer.slice(0, 5));
  const magic = String.fromCharCode(...header);
  if (magic !== '%PDF-') {
    throw new Error('Arquivo inválido. Selecione um documento .pdf autêntico.');
  }

  const record: StoredPdfDocument = {
    id: OFFICIAL_CALENDAR_PDF_ID,
    filename: file.name || 'calendario-academico.pdf',
    mimeType: 'application/pdf',
    sizeBytes: file.size,
    data: buffer,
    uploadedAt: Date.now(),
  };

  try {
    const extracted = await extractTextFromPdfRecord(record);
    if (extracted) {
      record.extractedText = extracted;
    }
  } catch {
    // extração opcional no upload; será reexecutada sob demanda na IA
  }

  const db = await getDb();
  await db.put('academicDocuments', record);
  return record;
}

export async function updatePdfExtractedText(id: string, extractedText: string): Promise<void> {
  if (!id || !extractedText.trim()) return;
  const db = await getDb();
  const existing = await db.get('academicDocuments', id);
  if (existing) {
    await db.put('academicDocuments', {
      ...existing,
      extractedText: extractedText.trim(),
    });
  }
}

export async function getAllAcademicPdfDocuments(): Promise<StoredPdfDocument[]> {
  const db = await getDb();
  return db.getAll('academicDocuments');
}

export async function deleteOfficialCalendarPdf(): Promise<void> {
  const db = await getDb();
  await db.delete('academicDocuments', OFFICIAL_CALENDAR_PDF_ID);
}

/* ==================== AGENDA ==================== */

export async function saveCalendarEvent(
  input: Omit<CalendarEvent, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: number }
): Promise<CalendarEvent> {
  const db = await getDb();
  const now = Date.now();
  const record: CalendarEvent = {
    ...input,
    id: input.id || generateId('evt'),
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
  await db.put('calendarEvents', record);
  return record;
}

export async function deleteCalendarEvent(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('calendarEvents', id);
}

/* ==================== ATALHOS & PREFERÊNCIAS ==================== */

export async function saveAppLink(link: Omit<AppLink, 'id'> & { id?: string }): Promise<AppLink> {
  const db = await getDb();
  const record: AppLink = {
    ...link,
    id: link.id || generateId('link'),
  };
  await db.put('appLinks', record);
  return record;
}

export async function saveAllAppLinks(links: AppLink[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('appLinks', 'readwrite');
  await tx.store.clear();
  for (let i = 0; i < links.length; i += 1) {
    await tx.store.put({ ...links[i], order: i });
  }
  await tx.done;
}

export async function deleteAppLink(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('appLinks', id);
}

export async function saveUserPreferences(prefs: UserPreferences): Promise<void> {
  const db = await getDb();
  await db.put('userPreferences', { key: 'preferences', value: prefs });
}

export async function saveNotificationSettings(settings: NotificationSettings): Promise<void> {
  const db = await getDb();
  await db.put('notificationSettings', { key: 'settings', value: settings });
}

/* ==================== FINANÇAS (NATIVO) ==================== */

function normalizeFinance(rawFinance?: Partial<FinanceData>): FinanceData {
  return {
    expenses: Array.isArray(rawFinance?.expenses) ? rawFinance.expenses : [],
    incomeConfig: {
      defaults: {
        salario: Number(rawFinance?.incomeConfig?.defaults?.salario) || 0,
        extra: Number(rawFinance?.incomeConfig?.defaults?.extra) || 0,
      },
      overrides:
        rawFinance?.incomeConfig?.overrides && typeof rawFinance.incomeConfig.overrides === 'object'
          ? rawFinance.incomeConfig.overrides
          : {},
    },
    statuses:
      rawFinance?.statuses && typeof rawFinance.statuses === 'object' ? rawFinance.statuses : {},
    saldoEmConta: Number.isFinite(Number(rawFinance?.saldoEmConta))
      ? Number(rawFinance?.saldoEmConta)
      : 0,
    receivables: Array.isArray(rawFinance?.receivables) ? rawFinance.receivables : [],
  };
}

// A confirmação pode chegar depois de uma edição em outra aba.
export async function saveFinanceData(finance: FinanceData, expected?: FinanceData): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('financeStore', 'readwrite');
  if (expected) {
    const current = await tx.store.get('state');
    if (JSON.stringify(normalizeFinance(current?.value)) !== JSON.stringify(expected)) {
      await tx.done;
      throw new Error('Os dados financeiros mudaram.');
    }
  }
  await tx.store.put({ key: 'state', value: finance });
  await tx.done;
}
