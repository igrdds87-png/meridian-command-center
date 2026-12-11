import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AcademicActivity,
  AcademicSubject,
  AppLink,
  CalendarEvent,
  FinanceData,
  KeyValueRecord,
  NotificationSettings,
  Reminder,
  ReminderList,
  StoredPdfDocument,
  Trip,
  UserPreferences,
} from './types';
import { DEFAULT_INITIAL_TRIP } from './travelSeed';

export const DB_NAME = 'MeridianDB';
export const DB_VERSION = 5;

export const DEFAULT_ASSISTANT_URL = 'https://gemini.google.com/';
export const CEJUSC_APP_URL = 'https://igrdds87-png.github.io/cejusc-empresarial/';
export const AVA_CEAP_URL = 'https://ava.ceap.br/form-login.php';
export const OFFICIAL_CALENDAR_PDF_ID = 'official-academic-calendar';

export const DEFAULT_FINANCE_DATA: FinanceData = {
  expenses: [],
  incomeConfig: {
    defaults: {
      salario: 0,
      extra: 0,
    },
    overrides: {},
  },
  statuses: {},
};

// Listas zeradas por padrão: o proprietário cria apenas suas próprias listas
export const DEFAULT_REMINDER_LISTS: ReminderList[] = [];

export const DEFAULT_APP_LINKS: AppLink[] = [
  {
    id: 'link-email',
    label: 'E-mail',
    url: 'https://mail.google.com/',
    order: 0,
    visible: true,
    isSystem: true,
  },
  {
    id: 'link-drive',
    label: 'Google Drive',
    url: 'https://drive.google.com/',
    order: 1,
    visible: true,
    isSystem: true,
  },
  {
    id: 'link-cejusc',
    label: 'CEJUSC Empresarial',
    url: CEJUSC_APP_URL,
    order: 2,
    visible: true,
    isSystem: true,
  },
];

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  assistantUrl: DEFAULT_ASSISTANT_URL,
  academicPortalUrl: AVA_CEAP_URL,
  privacyModeDefault: false,
  groqApiKey: '',
  geminiApiKey: '',
  ttsExtraApiKey: '',
  ttsAzureRegion: 'brazilsouth',
  pinConfig: {
    enabled: false,
    salt: '',
    hash: '',
    inactivityMinutes: 0,
    biometricEnabled: false,
    biometricCredentialId: '',
  },
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: false,
  leadMinutes: 15,
  alertAtTime: true,
  alertOneHourBefore: true,
  alertOneDayBefore: true,
  notifyAgenda: true,
  notifyReminders: true,
  notifyAcademic: true,
};

interface MeridianDBSchema extends DBSchema {
  reminders: {
    key: string;
    value: Reminder;
    indexes: {
      date: string;
      completed: number;
      priority: string;
      listId: string;
      updatedAt: number;
    };
  };
  reminderLists: {
    key: string;
    value: ReminderList;
    indexes: {
      name: string;
    };
  };
  academicSubjects: {
    key: string;
    value: AcademicSubject;
    indexes: {
      name: string;
      semester: string;
    };
  };
  academicActivities: {
    key: string;
    value: AcademicActivity;
    indexes: {
      subjectId: string;
      type: string;
      date: string;
      status: string;
      priority: string;
      updatedAt: number;
    };
  };
  academicDocuments: {
    key: string;
    value: StoredPdfDocument;
  };
  calendarEvents: {
    key: string;
    value: CalendarEvent;
    indexes: {
      date: string;
      category: string;
      updatedAt: number;
    };
  };
  appLinks: {
    key: string;
    value: AppLink;
    indexes: {
      order: number;
      visible: number;
    };
  };
  userPreferences: {
    key: string;
    value: KeyValueRecord;
  };
  notificationSettings: {
    key: string;
    value: KeyValueRecord;
  };
  financeStore: {
    key: string;
    value: KeyValueRecord<FinanceData>;
  };
  viagens: {
    key: string;
    value: Trip;
  };
}

let dbPromise: Promise<IDBPDatabase<MeridianDBSchema>> | null = null;

export function getDb(): Promise<IDBPDatabase<MeridianDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<MeridianDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('reminders')) {
          const store = db.createObjectStore('reminders', { keyPath: 'id' });
          store.createIndex('date', 'date');
          store.createIndex('completed', 'completed');
          store.createIndex('priority', 'priority');
          store.createIndex('listId', 'listId');
          store.createIndex('updatedAt', 'updatedAt');
        }

        if (!db.objectStoreNames.contains('reminderLists')) {
          const store = db.createObjectStore('reminderLists', { keyPath: 'id' });
          store.createIndex('name', 'name');
        }

        if (!db.objectStoreNames.contains('academicSubjects')) {
          const store = db.createObjectStore('academicSubjects', { keyPath: 'id' });
          store.createIndex('name', 'name');
          store.createIndex('semester', 'semester');
        }

        if (!db.objectStoreNames.contains('academicActivities')) {
          const store = db.createObjectStore('academicActivities', { keyPath: 'id' });
          store.createIndex('subjectId', 'subjectId');
          store.createIndex('type', 'type');
          store.createIndex('date', 'date');
          store.createIndex('status', 'status');
          store.createIndex('priority', 'priority');
          store.createIndex('updatedAt', 'updatedAt');
        }

        if (!db.objectStoreNames.contains('academicDocuments')) {
          db.createObjectStore('academicDocuments', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('calendarEvents')) {
          const store = db.createObjectStore('calendarEvents', { keyPath: 'id' });
          store.createIndex('date', 'date');
          store.createIndex('category', 'category');
          store.createIndex('updatedAt', 'updatedAt');
        }

        if (!db.objectStoreNames.contains('appLinks')) {
          const store = db.createObjectStore('appLinks', { keyPath: 'id' });
          store.createIndex('order', 'order');
          store.createIndex('visible', 'visible');
        }

        if (!db.objectStoreNames.contains('userPreferences')) {
          db.createObjectStore('userPreferences', { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains('notificationSettings')) {
          db.createObjectStore('notificationSettings', { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains('financeStore')) {
          db.createObjectStore('financeStore', { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains('viagens')) {
          db.createObjectStore('viagens', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

/**
 * Inicializa metadados estruturais e migra de forma não-destrutiva nomes/links oficiais
 * (corrige grafia SISJUSC -> CEJUSC Empresarial e preenche AVA CEAP se ainda vazio).
 */
export async function ensureInitialStores(): Promise<void> {
  const db = await getDb();

  // Limpeza única de listas padrão legadas vazias (versões anteriores) sem afetar listas criadas pelo usuário
  const cleanupFlag = await db.get('userPreferences', 'cleaned_legacy_default_lists_v3');
  if (!cleanupFlag) {
    const [existingLists, existingReminders] = await Promise.all([
      db.getAll('reminderLists'),
      db.getAll('reminders'),
    ]);
    const usedListIds = new Set(existingReminders.map((r) => r.listId));
    const tx = db.transaction('reminderLists', 'readwrite');
    for (const list of existingLists) {
      if (list.isDefault && !usedListIds.has(list.id)) {
        await tx.store.delete(list.id);
      }
    }
    await tx.done;
    await db.put('userPreferences', { key: 'cleaned_legacy_default_lists_v3', value: true });
  }

  const existingLinks = await db.getAll('appLinks');
  if (existingLinks.length === 0) {
    const tx = db.transaction('appLinks', 'readwrite');
    for (const link of DEFAULT_APP_LINKS) {
      await tx.store.put(link);
    }
    await tx.done;
  } else {
    // Migração não-destrutiva: corrige eventual link legado "SISJUSC" para "CEJUSC Empresarial" com URL oficial
    const legacySisjusc = existingLinks.find(
      (l) => l.id === 'link-sisjusc' || l.label.toUpperCase().includes('SISJUSC')
    );
    if (legacySisjusc) {
      const tx = db.transaction('appLinks', 'readwrite');
      await tx.store.delete(legacySisjusc.id);
      await tx.store.put({
        id: 'link-cejusc',
        label: 'CEJUSC Empresarial',
        url: legacySisjusc.url || CEJUSC_APP_URL,
        order: legacySisjusc.order,
        visible: legacySisjusc.visible,
        isSystem: true,
      });
      await tx.done;
    }
  }

  const prefRow = await db.get('userPreferences', 'preferences');
  if (!prefRow) {
    await db.put('userPreferences', { key: 'preferences', value: DEFAULT_USER_PREFERENCES });
  } else {
    const current = prefRow.value as Partial<UserPreferences>;
    const needsUpdate = !current.academicPortalUrl || !current.assistantUrl;
    if (needsUpdate) {
      await db.put('userPreferences', {
        key: 'preferences',
        value: {
          ...DEFAULT_USER_PREFERENCES,
          ...current,
          assistantUrl: current.assistantUrl || DEFAULT_ASSISTANT_URL,
          academicPortalUrl: current.academicPortalUrl || AVA_CEAP_URL,
        },
      });
    }
  }

  const notifRow = await db.get('notificationSettings', 'settings');
  if (!notifRow) {
    await db.put('notificationSettings', { key: 'settings', value: DEFAULT_NOTIFICATION_SETTINGS });
  }

  const financeRow = await db.get('financeStore', 'state');
  if (!financeRow) {
    await db.put('financeStore', { key: 'state', value: DEFAULT_FINANCE_DATA });
  }

  const TRIP_V2_FLAG = 'meridian_trip_jp_v3_seixas_litoralsul_applied';
  const existingTrips = await db.getAll('viagens');
  if (existingTrips.length === 0) {
    await db.put('viagens', { ...DEFAULT_INITIAL_TRIP, updatedAt: Date.now() });
    try {
      localStorage.setItem(TRIP_V2_FLAG, '1');
    } catch {
      // ignora
    }
  } else {
    let alreadyMigrated = false;
    try {
      alreadyMigrated = localStorage.getItem(TRIP_V2_FLAG) === '1';
    } catch {
      alreadyMigrated = false;
    }
    if (!alreadyMigrated) {
      const target = existingTrips.find((t) => t.id === DEFAULT_INITIAL_TRIP.id);
      if (target) {
        await db.put('viagens', { ...DEFAULT_INITIAL_TRIP, updatedAt: Date.now() });
      }
      try {
        localStorage.setItem(TRIP_V2_FLAG, '1');
      } catch {
        // ignora
      }
    }
  }
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
