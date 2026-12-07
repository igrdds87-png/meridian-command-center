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
import { computeNextRecurrenceDate, getTodayStr } from '../utils/dates';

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

export async function loadAllData(): Promise<MeridianSnapshot> {
  await ensureInitialStores();
  const db = await getDb();

  const [
    reminders,
    reminderLists,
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

  const mergedPrefs: UserPreferences = {
    ...DEFAULT_USER_PREFERENCES,
    ...((prefRow?.value as Partial<UserPreferences>) || {}),
    pinConfig: { ...DEFAULT_USER_PREFERENCES.pinConfig },
  };

  const mergedNotif: NotificationSettings = {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...((notifRow?.value as Partial<NotificationSettings>) || {}),
  };

  const rawFinance = financeRow?.value as Partial<FinanceData> | undefined;
  const mergedFinance: FinanceData = {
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
  };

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
  const record: Reminder = {
    ...input,
    id: input.id || generateId('rem'),
    createdAt: input.createdAt || now,
    updatedAt: now,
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
  await db.put('reminders', updated);

  let spawned: Reminder | undefined;
  const hasRecurrence =
    (reminder.recurrenceConfig && reminder.recurrenceConfig.frequency !== 'none') ||
    reminder.recurrence !== 'Nenhuma';

  if (nextCompleted && hasRecurrence) {
    const baseDate = reminder.date || getTodayStr();
    const nextDate = computeNextRecurrenceDate(baseDate, reminder.recurrence, reminder.recurrenceConfig);
    if (nextDate) {
      spawned = {
        ...reminder,
        id: generateId('rem'),
        date: nextDate,
        completed: false,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await db.put('reminders', spawned);
    }
  }

  return { updated, spawned };
}

export async function deleteReminder(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('reminders', id);
}

export async function saveReminderList(
  name: string,
  color: ListAccentColor = 'graphite',
  id?: string
): Promise<ReminderList> {
  const db = await getDb();
  const existing = id ? await db.get('reminderLists', id) : undefined;
  const record: ReminderList = {
    id: id || generateId('list'),
    name: name.trim(),
    color,
    isDefault: existing?.isDefault || false,
  };
  await db.put('reminderLists', record);
  return record;
}

export async function deleteReminderList(id: string): Promise<number> {
  const db = await getDb();
  const tx = db.transaction(['reminderLists', 'reminders'], 'readwrite');
  const allRem = await tx.objectStore('reminders').getAll();
  let deletedReminders = 0;

  for (const r of allRem) {
    if (r.listId === id) {
      await tx.objectStore('reminders').delete(r.id);
      deletedReminders += 1;
    }
  }

  await tx.objectStore('reminderLists').delete(id);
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

  const db = await getDb();
  await db.put('academicDocuments', record);
  return record;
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

export async function saveFinanceData(finance: FinanceData): Promise<void> {
  const db = await getDb();
  await db.put('financeStore', { key: 'state', value: finance });
}
