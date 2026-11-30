import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_USER_PREFERENCES,
} from '../database/db';
import { loadAllData, type MeridianSnapshot } from '../database/repositories';
import {
  loadCloudSyncMeta,
  pushEncryptedSyncNow,
  syncWithCloudNow,
  touchLocalUpdatedAt,
  type CloudSyncMeta,
} from '../services/cloudSyncService';
import {
  checkAndFireUpcomingNotifications,
  computeOverdueSummary,
  type OverdueSummary,
} from '../services/notificationService';

const PRIVACY_UI_FLAG = 'meridian_cc_privacy_mode_v1';
const LAST_ACTIVE_FLAG = 'meridian_cc_last_active_v1';
const THEME_PREF_FLAG = 'meridian_cc_theme_pref_v1';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export type QuickCreateTarget = 'reminder' | 'activity' | 'event' | null;
export type CloudSyncStatus = 'disconnected' | 'idle' | 'syncing' | 'synced' | 'error';

export interface QuickCreateRequest {
  target: Exclude<QuickCreateTarget, null>;
  date?: string;
}
export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastMessage {
  id: string;
  text: string;
  tone: ToastTone;
}

interface AppContextValue {
  ready: boolean;
  data: MeridianSnapshot;
  refreshData: (opts?: { skipCloudPush?: boolean }) => Promise<void>;
  themePref: ThemePreference;
  resolvedTheme: ResolvedTheme;
  cycleTheme: () => void;
  privacyMode: boolean;
  togglePrivacyMode: () => void;
  setPrivacyMode: (val: boolean) => void;
  isLocked: boolean;
  lockNow: () => void;
  unlockSession: () => void;
  overdueSummary: OverdueSummary;
  overdueBannerDismissed: boolean;
  dismissOverdueBanner: () => void;
  toasts: ToastMessage[];
  showToast: (text: string, tone?: ToastTone) => void;
  quickCreateTarget: QuickCreateTarget;
  quickCreateDate: string | undefined;
  triggerQuickCreate: (target: Exclude<QuickCreateTarget, null>, date?: string) => void;
  consumeQuickCreate: () => void;
  cloudMeta: CloudSyncMeta;
  cloudStatus: CloudSyncStatus;
  refreshCloudMeta: () => void;
  syncCloudNow: (silent?: boolean) => Promise<void>;
}

const emptySnapshot: MeridianSnapshot = {
  reminders: [],
  reminderLists: [],
  academicSubjects: [],
  academicActivities: [],
  officialCalendarPdf: null,
  calendarEvents: [],
  appLinks: [],
  userPreferences: DEFAULT_USER_PREFERENCES,
  notificationSettings: DEFAULT_NOTIFICATION_SETTINGS,
};

function readStoredThemePref(): ThemePreference {
  try {
    const val = localStorage.getItem(THEME_PREF_FLAG);
    if (val === 'light' || val === 'dark' || val === 'system') return val;
  } catch {
    // ignore
  }
  return 'system';
}

function resolveSystemTheme(): ResolvedTheme {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<MeridianSnapshot>(emptySnapshot);
  const [themePref, setThemePref] = useState<ThemePreference>(() => readStoredThemePref());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => {
    const pref = readStoredThemePref();
    return pref === 'system' ? resolveSystemTheme() : pref;
  });
  const [privacyMode, setPrivacyModeState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PRIVACY_UI_FLAG) === 'true';
    } catch {
      return false;
    }
  });
  const [isLocked, setIsLocked] = useState(false);
  const [overdueBannerDismissed, setOverdueBannerDismissed] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [quickCreateReq, setQuickCreateReq] = useState<QuickCreateRequest | null>(null);

  const [cloudMeta, setCloudMeta] = useState<CloudSyncMeta>(() => loadCloudSyncMeta());
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>(() =>
    loadCloudSyncMeta().connected ? 'synced' : 'disconnected'
  );

  const lastActivityRef = useRef<number>(Date.now());
  const initialLockCheckedRef = useRef(false);
  const pushTimerRef = useRef<number | null>(null);
  const syncInFlightRef = useRef(false);

  // Sincronização automática do tema Claro (Marfim) / Escuro (Obsidiana)
  useEffect(() => {
    const apply = (mode: ResolvedTheme) => {
      setResolvedTheme(mode);
      document.documentElement.dataset.theme = mode;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', mode === 'dark' ? '#0F1012' : '#F2EFE9');
      }
    };

    try {
      localStorage.setItem(THEME_PREF_FLAG, themePref);
    } catch {
      // ignore
    }

    if (themePref !== 'system') {
      apply(themePref);
      return;
    }

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    apply(mq.matches ? 'dark' : 'light');
    const listener = (e: MediaQueryListEvent) => apply(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, [themePref]);

  const cycleTheme = useCallback(() => {
    setThemePref((prev) => {
      if (prev === 'system') return resolvedTheme === 'dark' ? 'light' : 'dark';
      if (prev === 'light') return 'dark';
      return 'system';
    });
  }, [resolvedTheme]);

  const showToast = useCallback((text: string, tone: ToastTone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const refreshCloudMeta = useCallback(() => {
    const meta = loadCloudSyncMeta();
    setCloudMeta(meta);
    setCloudStatus(meta.connected ? 'synced' : 'disconnected');
  }, []);

  const scheduleCloudPush = useCallback(() => {
    const meta = loadCloudSyncMeta();
    if (!meta.connected) return;
    touchLocalUpdatedAt();
    if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);

    pushTimerRef.current = window.setTimeout(async () => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setCloudStatus('syncing');
      try {
        await pushEncryptedSyncNow();
        setCloudMeta(loadCloudSyncMeta());
        setCloudStatus('synced');
      } catch {
        setCloudStatus('error');
      } finally {
        syncInFlightRef.current = false;
      }
    }, 1500);
  }, []);

  const refreshData = useCallback(
    async (opts?: { skipCloudPush?: boolean }) => {
      const snapshot = await loadAllData();
      setData(snapshot);

      if (!initialLockCheckedRef.current) {
        initialLockCheckedRef.current = true;
        if (snapshot.userPreferences.privacyModeDefault) {
          setPrivacyModeState(true);
        }

        const pinCfg = snapshot.userPreferences.pinConfig;
        const hasAuth = Boolean(
          pinCfg.enabled && (pinCfg.hash || (pinCfg.biometricEnabled && pinCfg.biometricCredentialId))
        );
        if (hasAuth) {
          const timeoutMin =
            typeof pinCfg.inactivityMinutes === 'number' ? pinCfg.inactivityMinutes : 10;
          const lastActiveRaw = Number(localStorage.getItem(LAST_ACTIVE_FLAG) || '0');
          const elapsedMin = lastActiveRaw > 0 ? (Date.now() - lastActiveRaw) / 60000 : Infinity;
          if (timeoutMin === 0 || elapsedMin >= timeoutMin) {
            setIsLocked(true);
          }
        }
      } else if (!opts?.skipCloudPush) {
        scheduleCloudPush();
      }

      setReady(true);
    },
    [scheduleCloudPush]
  );

  const syncCloudNow = useCallback(
    async (silent = false) => {
      const meta = loadCloudSyncMeta();
      if (!meta.connected || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setCloudStatus('syncing');
      try {
        const res = await syncWithCloudNow();
        setCloudMeta(loadCloudSyncMeta());
        setCloudStatus('synced');
        if (res.updatedLocally) {
          await refreshData({ skipCloudPush: true });
        }
        if (!silent) {
          showToast('Nuvem sincronizada com criptografia AES-256-GCM.', 'success');
        }
      } catch (err) {
        setCloudStatus('error');
        if (!silent) {
          showToast(
            err instanceof Error ? err.message : 'Erro ao sincronizar com a nuvem.',
            'danger'
          );
        }
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [refreshData, showToast]
  );

  useEffect(() => {
    void refreshData({ skipCloudPush: true });
  }, [refreshData]);

  // Sincronização automática ao abrir o app (quando desbloqueado e conectado)
  useEffect(() => {
    if (!ready || isLocked) return;
    if (loadCloudSyncMeta().connected) {
      void syncCloudNow(true);
    }
  }, [ready, isLocked, syncCloudNow]);

  useEffect(() => {
    if (privacyMode) {
      document.body.classList.add('privacy-mode');
    } else {
      document.body.classList.remove('privacy-mode');
    }
    try {
      localStorage.setItem(PRIVACY_UI_FLAG, privacyMode ? 'true' : 'false');
    } catch {
      // ignora
    }
  }, [privacyMode]);

  const setPrivacyMode = useCallback((val: boolean) => {
    setPrivacyModeState(val);
  }, []);

  const togglePrivacyMode = useCallback(() => {
    setPrivacyModeState((prev) => !prev);
  }, []);

  const lockNow = useCallback(() => {
    const pinCfg = data.userPreferences.pinConfig;
    const hasAuth = Boolean(
      pinCfg.enabled && (pinCfg.hash || (pinCfg.biometricEnabled && pinCfg.biometricCredentialId))
    );
    if (hasAuth) {
      setIsLocked(true);
    }
  }, [data.userPreferences.pinConfig]);

  const unlockSession = useCallback(() => {
    lastActivityRef.current = Date.now();
    try {
      localStorage.setItem(LAST_ACTIVE_FLAG, String(Date.now()));
    } catch {
      // ignora
    }
    setIsLocked(false);
  }, []);

  // Monitoramento de inatividade (padrão 10 minutos) + sincronização ao retornar
  useEffect(() => {
    const pinCfg = data.userPreferences.pinConfig;
    const hasAuth = Boolean(
      pinCfg.enabled && (pinCfg.hash || (pinCfg.biometricEnabled && pinCfg.biometricCredentialId))
    );
    const timeoutMin =
      typeof pinCfg.inactivityMinutes === 'number' ? pinCfg.inactivityMinutes : 10;

    if (!hasAuth) {
      setIsLocked(false);
    }

    const markActive = () => {
      if (isLocked) return;
      lastActivityRef.current = Date.now();
      try {
        localStorage.setItem(LAST_ACTIVE_FLAG, String(Date.now()));
      } catch {
        // ignora
      }
    };

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, markActive, { passive: true }));

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const elapsedMin = (Date.now() - lastActivityRef.current) / 60000;
        if (hasAuth && (timeoutMin === 0 || elapsedMin >= timeoutMin)) {
          setIsLocked(true);
        } else if (loadCloudSyncMeta().connected) {
          void syncCloudNow(true);
        }
      } else {
        lastActivityRef.current = Date.now();
        try {
          localStorage.setItem(LAST_ACTIVE_FLAG, String(Date.now()));
        } catch {
          // ignora
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const interval = window.setInterval(() => {
      if (hasAuth && timeoutMin > 0 && !isLocked) {
        const elapsedMin = (Date.now() - lastActivityRef.current) / 60000;
        if (elapsedMin >= timeoutMin) {
          setIsLocked(true);
        }
      }
    }, 15_000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, markActive));
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(interval);
    };
  }, [data.userPreferences.pinConfig, isLocked, syncCloudNow]);

  useEffect(() => {
    if (!ready) return;
    const runCheck = () => {
      checkAndFireUpcomingNotifications(
        data.notificationSettings,
        data.calendarEvents,
        data.reminders,
        data.academicActivities
      );
    };
    runCheck();
    const timer = window.setInterval(runCheck, 60_000);
    return () => window.clearInterval(timer);
  }, [ready, data.notificationSettings, data.calendarEvents, data.reminders, data.academicActivities]);

  const overdueSummary = computeOverdueSummary(data.reminders, data.academicActivities);

  return (
    <AppContext.Provider
      value={{
        ready,
        data,
        refreshData,
        themePref,
        resolvedTheme,
        cycleTheme,
        privacyMode,
        togglePrivacyMode,
        setPrivacyMode,
        isLocked,
        lockNow,
        unlockSession,
        overdueSummary,
        overdueBannerDismissed,
        dismissOverdueBanner: () => setOverdueBannerDismissed(true),
        toasts,
        showToast,
        quickCreateTarget: quickCreateReq?.target ?? null,
        quickCreateDate: quickCreateReq?.date,
        triggerQuickCreate: (target, date) => setQuickCreateReq({ target, date }),
        consumeQuickCreate: () => setQuickCreateReq(null),
        cloudMeta,
        cloudStatus,
        refreshCloudMeta,
        syncCloudNow,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp deve ser utilizado dentro de AppProvider');
  }
  return ctx;
}
