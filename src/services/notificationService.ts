import type { AcademicActivity, CalendarEvent, NotificationSettings, Reminder } from '../database/types';
import { addDays, getNowTimeStr, getTodayStr, timeToMinutes } from '../utils/dates';

const notifiedSessionKeys = new Set<string>();

export function isNotificationApiSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationApiSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermissionManual(): Promise<NotificationPermission | 'unsupported'> {
  if (!isNotificationApiSupported()) return 'unsupported';
  return Notification.requestPermission();
}

/**
 * Dispara notificação local utilizando prioritariamente o Service Worker da PWA
 * (obrigatório no Chrome Android PWA) com fallback para Notification API no desktop.
 */
export async function dispatchLocalNotification(
  tag: string,
  title: string,
  body: string
): Promise<boolean> {
  if (!isNotificationApiSupported() || Notification.permission !== 'granted') {
    return false;
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: './icon-192.png',
          badge: './icon-192.png',
          tag,
        });
        return true;
      }
    }
  } catch {
    // fallback abaixo
  }

  try {
    new Notification(title, {
      body,
      icon: './icon-192.png',
      tag,
    });
    return true;
  } catch {
    return false;
  }
}

export interface OverdueSummary {
  overdueReminders: number;
  overdueAcademic: number;
  total: number;
}

export function computeOverdueSummary(
  reminders: Reminder[],
  activities: AcademicActivity[]
): OverdueSummary {
  const today = getTodayStr();
  const nowTime = getNowTimeStr();

  const overdueReminders = reminders.filter((r) => {
    if (r.completed || !r.date) return false;
    if (r.date < today) return true;
    if (r.date === today && r.time && r.time < nowTime) return true;
    return false;
  }).length;

  const overdueAcademic = activities.filter((a) => {
    if (a.status === 'Concluído' || a.status === 'Entregue' || a.status === 'Cancelado') return false;
    const refDate = a.dueDate || a.date;
    if (!refDate) return false;
    if (refDate < today) return true;
    if (refDate === today && a.time && a.time < nowTime) return true;
    return false;
  }).length;

  return {
    overdueReminders,
    overdueAcademic,
    total: overdueReminders + overdueAcademic,
  };
}

export function checkAndFireUpcomingNotifications(
  settings: NotificationSettings,
  events: CalendarEvent[],
  reminders: Reminder[],
  activities: AcademicActivity[]
): void {
  if (!settings.enabled || !isNotificationApiSupported() || Notification.permission !== 'granted') {
    return;
  }

  const today = getTodayStr();
  const tomorrow = addDays(today, 1);
  const nowMin = timeToMinutes(getNowTimeStr());
  if (nowMin === null) return;

  const fireOnce = (key: string, title: string, body: string) => {
    if (notifiedSessionKeys.has(key)) return;
    notifiedSessionKeys.add(key);
    void dispatchLocalNotification(key, title, body);
  };

  const checkTimedWindows = (
    prefix: string,
    id: string,
    date: string,
    time: string,
    label: string,
    title: string
  ) => {
    if (date === tomorrow && settings.alertOneDayBefore) {
      fireOnce(
        `${prefix}:1d:${id}:${date}`,
        `${label} amanhã${time ? ` · ${time}` : ''}`,
        title
      );
      return;
    }

    if (date !== today || !time) return;
    const targetMin = timeToMinutes(time);
    if (targetMin === null) return;
    const diff = targetMin - nowMin;

    if (settings.alertAtTime && diff >= -1 && diff <= 2) {
      fireOnce(`${prefix}:now:${id}:${date}:${time}`, `${label} agora · ${time}`, title);
    } else if (settings.alertOneHourBefore && diff > 2 && diff <= 60) {
      fireOnce(`${prefix}:1h:${id}:${date}:${time}`, `${label} em breve · ${time}`, title);
    }
  };

  if (settings.notifyAgenda) {
    for (const ev of events) {
      if (ev.allDay) {
        if (ev.date === tomorrow && settings.alertOneDayBefore) {
          fireOnce(`ev:1d:${ev.id}:${ev.date}`, 'Compromisso amanhã (Dia inteiro)', ev.title);
        }
        continue;
      }
      checkTimedWindows('ev', ev.id, ev.date, ev.startTime, 'Compromisso', ev.title);
    }
  }

  if (settings.notifyReminders) {
    for (const rem of reminders) {
      if (rem.completed || !rem.date) continue;
      if (!rem.time) {
        if (rem.date === tomorrow && settings.alertOneDayBefore) {
          fireOnce(`rem:1d:${rem.id}:${rem.date}`, 'Lembrete para amanhã', rem.title);
        }
        continue;
      }
      checkTimedWindows('rem', rem.id, rem.date, rem.time, 'Lembrete', rem.title);
    }
  }

  if (settings.notifyAcademic) {
    for (const act of activities) {
      if (act.status === 'Concluído' || act.status === 'Entregue' || act.status === 'Cancelado') continue;
      const refDate = act.dueDate || act.date;
      if (!refDate) continue;
      if (!act.time) {
        if (refDate === tomorrow && settings.alertOneDayBefore) {
          fireOnce(`act:1d:${act.id}:${refDate}`, `${act.type} amanhã · Faculdade`, act.title);
        }
        continue;
      }
      checkTimedWindows('act', act.id, refDate, act.time, `${act.type} (Faculdade)`, act.title);
    }
  }
}
