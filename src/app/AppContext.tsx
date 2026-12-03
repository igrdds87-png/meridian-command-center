import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { triggerIntroVideoPlay } from '../components/MeridianIntroSplash';
import {
  DEFAULT_FINANCE_DATA,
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
} from '../services/cloudSync';
import {
  checkAndFireUpcomingNotifications,
  computeOverdueSummary,
  type OverdueSummary,
} from '../services/notificationService';

const PRIVACY_UI_FLAG = 'meridian_cc_privacy_mode_v1';
const LAST_ACTIVE_FLAG = 'meridian_cc_last_active_v1';
const LAST_UNLOCKED_FLAG = 'meridian_cc_last_unlocked_at_v1';
const THEME_PREF_FLAG = 'meridian_cc_theme_pref_v1';
const INTRO_ENABLED_FLAG = 'meridian_cc_intro_enabled_v1';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export type QuickCreateTarget = 'reminder' | 'activity' | 'event' | 'expense' | null;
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
  setThemePref: (pref: ThemePreference) => void;
  cycleTheme: () => void;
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
  cloudError: string;
  refreshCloudMeta: () => void;
  syncCloudNow: (silent?: boolean) => Promise<void>;
  introEnabled: boolean;
  setIntroEnabled: (val: boolean) => void;
  introActive: boolean;
  introRunId: number;
  replayIntro: () => void;
  finishIntro: () => void;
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
  finance: DEFAULT_FINANCE_DATA,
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

function readStoredIntroEnabled(): boolean {
  try {
    const val = localStorage.getItem(INTRO_ENABLED_FLAG);
    if (val === 'false') return false;
  } catch {
    // ignore
  }
  return true;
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
  const [isLocked, setIsLocked] = useState(true);
  const [overdueBannerDismissed, setOverdueBannerDismissed] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [quickCreateReq, setQuickCreateReq] = useState<QuickCreateRequest | null>(null);

  const [cloudMeta, setCloudMeta] = useState<CloudSyncMeta>(() => loadCloudSyncMeta());
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>(() =>
    loadCloudSyncMeta().connected ? 'synced' : 'disconnected'
  );
  const [cloudError, setCloudError] = useState('');
  const [introEnabled, setIntroEnabledState] = useState<boolean>(() => readStoredIntroEnabled());
  const [introActive, setIntroActive] = useState<boolean>(false);
  const [introRunId, setIntroRunId] = useState(1);

  const setIntroEnabled = useCallback((val: boolean) => {
    setIntroEnabledState(val);
    try {
      localStorage.setItem(INTRO_ENABLED_FLAG, val ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, []);

  const replayIntro = useCallback(() => {
    setIntroRunId((n) => n + 1);
    setIntroActive(true);
    triggerIntroVideoPlay();
  }, []);

  const finishIntro = useCallback(() => {
    setIntroActive(false);
  }, []);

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
        meta.setAttribute('content', mode === 'dark' ? '#0E1013' : '#FAFAFA');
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
    if (!meta.connected) setCloudError('');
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
      setCloudError('');
      try {
        const res = await pushEncryptedSyncNow();
        setCloudMeta(loadCloudSyncMeta());
        setCloudStatus('synced');
        if (res.updatedLocally) {
          const snapshot = await loadAllData();
          setData(snapshot);
        }
      } catch (err) {
        setCloudStatus('error');
        setCloudError(err instanceof Error ? err.message : 'Sem conexão. Salvo localmente.');
      } finally {
        syncInFlightRef.current = false;
      }
    }, 650);
  }, []);

  const refreshData = useCallback(
    async (opts?: { skipCloudPush?: boolean }) => {
      const snapshot = await loadAllData();
      setData(snapshot);

      if (!initialLockCheckedRef.current) {
        initialLockCheckedRef.current = true;

        const pinCfg = snapshot.userPreferences.pinConfig;
        const hasAuth = Boolean(
          pinCfg.enabled && (pinCfg.hash || (pinCfg.biometricEnabled && pinCfg.biometricCredentialId))
        );
        if (hasAuth) {
          const timeoutMin =
            typeof pinCfg.inactivityMinutes === 'number' ? pinCfg.inactivityMinutes : 10;
          const lastUnlockedAt = Number(localStorage.getItem(LAST_UNLOCKED_FLAG) || '0');
          const lastActivityAt = Number(localStorage.getItem(LAST_ACTIVE_FLAG) || '0');
          const refTime = Math.max(lastUnlockedAt, lastActivityAt);
          const elapsedMin = refTime > 0 ? (Date.now() - refTime) / 60000 : Infinity;

          if (lastUnlockedAt > 0 && timeoutMin > 0 && elapsedMin < timeoutMin) {
            // Sessão ainda válida (< 10 min de inatividade): libera acesso direto sem repetir PIN nem vídeo
            lastActivityRef.current = Date.now();
            try {
              localStorage.setItem(LAST_ACTIVE_FLAG, String(Date.now()));
            } catch {
              // ignora
            }
            setIsLocked(false);
            setIntroActive(false);
          } else {
            // Primeira abertura da sessão ou inatividade >= 10 min: exige PIN/Biometria antes do vídeo
            try {
              localStorage.removeItem(LAST_UNLOCKED_FLAG);
            } catch {
              // ignora
            }
            setIsLocked(true);
            setIntroActive(false);
          }
        } else {
          setIsLocked(false);
          if (readStoredIntroEnabled()) {
            setIntroActive(true);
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
      setCloudError('');
      try {
        const res = await syncWithCloudNow();
        setCloudMeta(loadCloudSyncMeta());
        setCloudStatus('synced');
        if (res.updatedLocally) {
          await refreshData({ skipCloudPush: true });
        }
        if (!silent) {
          showToast(
            res.updatedLocally
              ? 'Dados atualizados a partir da nuvem cifrada.'
              : 'Nuvem conectada e sincronizada (AES-256-GCM).',
            'success'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao sincronizar com a nuvem.';
        setCloudStatus('error');
        setCloudError(msg);
        if (!silent) {
          showToast(msg, 'danger');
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

  // Sincronização automática em tempo real (abertura, foco, retorno e polling 30s)
  useEffect(() => {
    if (!ready || isLocked || !cloudMeta.connected) return;

    void syncCloudNow(true);

    const handleFocus = () => {
      void syncCloudNow(true);
    };
    const handleOnline = () => {
      void syncCloudNow(true);
    };

    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);

    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncCloudNow(true);
      }
    }, 30_000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(pollId);
    };
  }, [ready, isLocked, cloudMeta.connected, syncCloudNow]);

  // Garante que qualquer flag antiga de borrão seja removida
  useEffect(() => {
    document.body.classList.remove('privacy-mode');
    try {
      localStorage.removeItem(PRIVACY_UI_FLAG);
    } catch {
      // ignora
    }
  }, []);

  const lockNow = useCallback(() => {
    const pinCfg = data.userPreferences.pinConfig;
    const hasAuth = Boolean(
      pinCfg.enabled && (pinCfg.hash || (pinCfg.biometricEnabled && pinCfg.biometricCredentialId))
    );
    if (hasAuth) {
      try {
        localStorage.removeItem(LAST_UNLOCKED_FLAG);
      } catch {
        // ignora
      }
      setIsLocked(true);
    }
  }, [data.userPreferences.pinConfig]);

  const unlockSession = useCallback(() => {
    const nowTs = Date.now();
    lastActivityRef.current = nowTs;
    try {
      localStorage.setItem(LAST_UNLOCKED_FLAG, String(nowTs));
      localStorage.setItem(LAST_ACTIVE_FLAG, String(nowTs));
    } catch {
      // ignora
    }
    setIsLocked(false);
    // Dispara a abertura imediatamente na interação de desbloqueio (áudio 100% liberado)
    if (introEnabled) {
      setIntroRunId((n) => n + 1);
      setIntroActive(true);
      triggerIntroVideoPlay();
    }
  }, [introEnabled]);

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
        setThemePref,
        cycleTheme,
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
        cloudError,
        refreshCloudMeta,
        syncCloudNow,
        introEnabled,
        setIntroEnabled,
        introActive,
        introRunId,
        replayIntro,
        finishIntro,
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
