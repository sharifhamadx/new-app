import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { DailyNotificationPrefs, HealthProfile } from '../types';
import { apiFetch } from './sessionClient';

const PREFS_STORAGE_KEY = 'aegea_daily_notification_prefs_v1';
const ANDROID_CHANNEL_ID = 'aegea-morning-alerts';
const NATIVE_DAILY_NOTIFICATION_ID = 8801;

export const DEFAULT_DAILY_NOTIFICATION_PREFS: DailyNotificationPrefs = {
  enabled: false,
  scheduledTime: '08:00',
  city: 'Athens',
  reminderType: 'both',
  customPlaceName: '',
  includeWeatherReport: true,
  includeHealthFoodTip: true,
  lastFiredDateKey: '',
};

function isNativeAndroidOrIos(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loadDailyNotificationPrefs(): DailyNotificationPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_DAILY_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed?.enabled),
      scheduledTime:
        typeof parsed?.scheduledTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.scheduledTime)
          ? parsed.scheduledTime
          : '08:00',
      city: typeof parsed?.city === 'string' && parsed.city.trim() ? parsed.city.trim() : 'Athens',
      reminderType:
        parsed?.reminderType === 'landmark' || parsed?.reminderType === 'restaurant'
          ? parsed.reminderType
          : 'both',
      customPlaceName: typeof parsed?.customPlaceName === 'string' ? parsed.customPlaceName : '',
      includeWeatherReport: parsed?.includeWeatherReport !== false,
      includeHealthFoodTip: parsed?.includeHealthFoodTip !== false,
      lastFiredDateKey: typeof parsed?.lastFiredDateKey === 'string' ? parsed.lastFiredDateKey : '',
    };
  } catch {
    return DEFAULT_DAILY_NOTIFICATION_PREFS;
  }
}

export function saveDailyNotificationPrefs(prefs: DailyNotificationPrefs): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

export function isTimeToFireDailyBriefing(
  prefs: DailyNotificationPrefs,
  now: Date = new Date()
): boolean {
  if (!prefs.enabled) return false;
  const todayKey = getLocalDateKey(now);
  if (prefs.lastFiredDateKey === todayKey) return false;

  const [hhStr, mmStr] = String(prefs.scheduledTime || '08:00').split(':');
  const targetH = Number(hhStr);
  const targetM = Number(mmStr);
  if (!Number.isFinite(targetH) || !Number.isFinite(targetM)) return false;

  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const targetMinutes = targetH * 60 + targetM;
  return currentMinutes >= targetMinutes;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function ensureNativeChannel(): Promise<void> {
  if (!isNativeAndroidOrIos()) return;
  try {
    await LocalNotifications.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: 'AEGEA Daily Morning Alerts',
      description: 'Daily weather report, visit reminders, and health food alerts on lock screen',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
    });
  } catch {
    // ignore if channel already exists or platform doesn't support channels
  }
}

export async function requestSystemNotificationPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
  if (isNativeAndroidOrIos()) {
    try {
      const perm = await LocalNotifications.requestPermissions();
      await ensureNativeChannel();
      return perm.display === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }

  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    const perm = await Notification.requestPermission();
    return perm;
  } catch {
    return Notification.permission || 'default';
  }
}

export async function getSystemNotificationPermissionStatus(): Promise<string> {
  if (isNativeAndroidOrIos()) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      return perm.display || 'prompt';
    } catch {
      return 'prompt';
    }
  }
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission || 'default';
}

export async function getActiveWebPushSubscription(): Promise<PushSubscription | null> {
  if (isNativeAndroidOrIos()) return null;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return null;
  }
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
    ]);
    if (!reg || !reg.pushManager) return null;
    let sub = await reg.pushManager.getSubscription();
    if (!sub && Notification.permission === 'granted') {
      const keyRes = await apiFetch('/api/push/vapid-public-key');
      const keyData = await keyRes.json().catch(() => ({}));
      if (keyData?.publicKey) {
        const appServerKey = urlBase64ToUint8Array(keyData.publicKey);
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey.buffer as ArrayBuffer,
        });
      }
    }
    return sub;
  } catch {
    return null;
  }
}

function playNotificationToneChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playBeep = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };
    playBeep(880, now, 0.14);
    playBeep(1174.66, now + 0.16, 0.22);
    window.setTimeout(() => void ctx.close().catch(() => {}), 700);
  } catch {
    // ignore audio autoplay restrictions
  }
}

export async function dispatchSystemNotification(title: string, body: string): Promise<boolean> {
  if (isNativeAndroidOrIos()) {
    try {
      await ensureNativeChannel();
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') {
        const asked = await LocalNotifications.requestPermissions();
        if (asked.display !== 'granted') return false;
      }
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.floor(100000 + Math.random() * 800000),
            title,
            body,
            channelId: ANDROID_CHANNEL_ID,
            schedule: { at: new Date(Date.now() + 600), allowWhileIdle: true },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  playNotificationToneChime();

  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1400)),
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: 'aegea-daily-briefing',
          renotify: true,
          requireInteraction: true,
          silent: false,
          vibrate: [250, 120, 250],
          data: { url: '/' },
        } as NotificationOptions);
        return true;
      }
    }
  } catch {
    // fallback to Notification constructor below
  }

  try {
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      tag: 'aegea-daily-briefing',
      silent: false,
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncDailyScheduleToSystem(
  prefs: DailyNotificationPrefs,
  healthProfile: HealthProfile,
  languageName: string
): Promise<void> {
  // 1. Native Android APK exact AlarmManager schedule (runs even when locked/closed)
  if (isNativeAndroidOrIos()) {
    try {
      await ensureNativeChannel();
      await LocalNotifications.cancel({ notifications: [{ id: NATIVE_DAILY_NOTIFICATION_ID }] });
      if (!prefs.enabled) return;

      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') return;

      const [hh, mm] = String(prefs.scheduledTime || '08:00').split(':').map(Number);
      const hour = Number.isFinite(hh) ? hh : 8;
      const minute = Number.isFinite(mm) ? mm : 0;

      // Build initial rich briefing text for native repeating schedule
      let title = `☀️ AEGEA · ${prefs.city}`;
      let body = `${prefs.city}: طقس اليوم، تذكير زيارة المعلم/المطعم وتوصية الطعام جاهزة.`;
      try {
        const res = await apiFetch('/api/daily-briefing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            city: prefs.city || 'Athens',
            language: languageName,
            scheduledTime: prefs.scheduledTime || '08:00',
            reminderType: prefs.reminderType || 'both',
            customPlaceName: prefs.customPlaceName || '',
            includeWeatherReport: prefs.includeWeatherReport !== false,
            includeHealthFoodTip: prefs.includeHealthFoodTip !== false,
            healthProfile,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.report) {
          title = data.report.notificationTitle;
          body = data.report.notificationBody;
        }
      } catch {
        // keep concise fallback
      }

      await LocalNotifications.schedule({
        notifications: [
          {
            id: NATIVE_DAILY_NOTIFICATION_ID,
            title,
            body,
            channelId: ANDROID_CHANNEL_ID,
            schedule: {
              on: { hour, minute },
              repeats: true,
              allowWhileIdle: true,
            },
          },
        ],
      });
    } catch {
      // ignore native schedule errors gracefully
    }
    return;
  }

  // 2. Web / Mobile Chrome / PWA real background Web Push subscription
  try {
    const sub = await getActiveWebPushSubscription();
    if (!sub) return;
    if (!prefs.enabled) {
      await apiFetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      return;
    }

    await apiFetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        scheduledTime: prefs.scheduledTime || '08:00',
        timezoneOffsetMinutes: new Date().getTimezoneOffset(),
        city: prefs.city || 'Athens',
        reminderType: prefs.reminderType || 'both',
        customPlaceName: prefs.customPlaceName || '',
        includeWeatherReport: prefs.includeWeatherReport !== false,
        includeHealthFoodTip: prefs.includeHealthFoodTip !== false,
        healthProfile,
        language: languageName,
        enabled: true,
      }),
    });
  } catch {
    // non-fatal background push sync
  }
}
