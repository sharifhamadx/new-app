import React, { useEffect, useState } from 'react';
import {
  DailyNotificationPrefs,
  FavoriteItem,
  HealthProfile,
  Language,
} from '../types';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  HeartPulse,
  Loader2,
  MapPin,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  getSystemNotificationPermissionStatus,
  requestSystemNotificationPermission,
} from '../utils/dailyNotifications';

interface DailyNotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: Language;
  prefs: DailyNotificationPrefs;
  onUpdatePrefs: (next: DailyNotificationPrefs) => void;
  healthProfile: HealthProfile;
  onOpenHealthSettings: () => void;
  favorites: FavoriteItem[];
  isGenerating: boolean;
  onTriggerNow: () => Promise<boolean>;
}

const CITY_PRESETS = [
  'Athens',
  'Santorini',
  'Mykonos',
  'Thessaloniki',
  'Heraklion',
  'Rhodes',
  'Corfu',
];

const TIME_PRESETS = ['07:00', '08:00', '09:00', '10:00', '12:00', '18:00'];

export const DailyNotificationsModal: React.FC<DailyNotificationsModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  prefs,
  onUpdatePrefs,
  healthProfile,
  onOpenHealthSettings,
  favorites,
  isGenerating,
  onTriggerNow,
}) => {
  const isAr = String(currentLang || '').toLowerCase().startsWith('ar');
  const [permState, setPermState] = useState<string>('default');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    void getSystemNotificationPermissionStatus().then((st) => setPermState(st));
  }, [isOpen]);

  if (!isOpen) return null;

  const hasHealthConfig =
    (healthProfile?.conditions?.length || 0) > 0 || Boolean(healthProfile?.allergiesOrNotes?.trim());

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    if (nextEnabled && permState !== 'granted' && permState !== 'unsupported') {
      const res = await requestSystemNotificationPermission();
      setPermState(res);
    }
    onUpdatePrefs({ ...prefs, enabled: nextEnabled });
    setStatusFeedback(
      nextEnabled
        ? isAr
          ? `تم ضبط الإشعار اليومي الساعة ${prefs.scheduledTime} ليصل إلى شريط الهاتف وشاشة القفل بالنغمة.`
          : `Daily alert scheduled for ${prefs.scheduledTime} on your phone shade & lock screen.`
        : isAr
        ? 'تم إيقاف الإشعارات اليومية.'
        : 'Daily notifications paused.'
    );
  };

  const handleEnableSystemPerm = async () => {
    const res = await requestSystemNotificationPermission();
    setPermState(res);
    if (res === 'granted') {
      setStatusFeedback(
        isAr
          ? 'تم السماح بإشعارات شريط الهاتف وشاشة القفل بالنغمة ✓'
          : 'Phone status-bar & lock-screen alerts with sound enabled ✓'
      );
    } else {
      setStatusFeedback(
        isAr
          ? 'تأكد من تفعيل الإشعارات للتطبيق من إعدادات إشعارات الهاتف ليظهر على شاشة القفل.'
          : 'Ensure notifications are allowed in your phone settings so alerts appear on lock screen.'
      );
    }
  };

  const handleSendTestPush = async () => {
    if (permState !== 'granted') {
      const asked = await requestSystemNotificationPermission();
      setPermState(asked);
    }
    const ok = await onTriggerNow();
    setStatusFeedback(
      ok
        ? isAr
          ? 'تم إرسال الإشعار إلى شريط الإشعارات الأعلى في الهاتف بالنغمة ✓'
          : 'Notification sent to your phone top bar & lock screen with sound ✓'
        : isAr
        ? 'يرجى منح إذن الإشعارات أعلاه أولاً ليظهر في شريط الهاتف.'
        : 'Please grant notification permission above so it appears in your phone status bar.'
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto print:hidden"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-xl bg-white dark:bg-[#0B1D36] rounded-2xl shadow-2xl border border-slate-200 dark:border-[#163256] overflow-hidden my-4 sm:my-6 max-h-[92dvh] flex flex-col">
        <div className="aegean-meander-border w-full shrink-0" />

        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-[#163256] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-[#082F5E] text-[#0D5EAF] dark:text-sky-300 flex items-center justify-center shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-editorial text-base sm:text-xl font-bold text-[#082F5E] dark:text-white truncate">
                {isAr ? 'إعدادات إشعارات الهاتف وشاشة القفل' : 'Phone & Lock-Screen Daily Alerts'}
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                {isAr
                  ? 'يصل الإشعار لشريط الهاتف وشاشة القفل بالنغمة في الساعة المحددة'
                  : 'Delivered to your phone notification bar & lock screen with sound'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Settings Only — Notifications Deliver Directly to OS Notification Shade / Lock Screen */}
        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto">
          <div className="p-4 rounded-2xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-[#082F5E] dark:text-white">
                  {isAr ? 'تشغيل الإشعار اليومي التلقائي' : 'Enable Daily Lock-Screen Alert'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAr
                    ? `يرسل تقرير الطقس + تذكير الزيارة + وجبتك الصحية الساعة ${prefs.scheduledTime}`
                    : `Sends weather + visit reminder + health meal advice at ${prefs.scheduledTime}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleToggleEnabled(!prefs.enabled)}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                  prefs.enabled
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {prefs.enabled ? (isAr ? 'مفعّل ✓' : 'Enabled ✓') : isAr ? 'تشغيل الآن' : 'Turn On'}
              </button>
            </div>

            {/* Time Selection */}
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#163256]">
              <label className="text-xs font-bold text-[#082F5E] dark:text-slate-200 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400" />
                <span>{isAr ? 'الساعة المحددة يومياً:' : 'Scheduled Daily Time:'}</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="time"
                  value={prefs.scheduledTime}
                  onChange={(e) =>
                    onUpdatePrefs({ ...prefs, scheduledTime: e.target.value || '08:00', lastFiredDateKey: '' })
                  }
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs font-bold text-[#082F5E] dark:text-white"
                />
                {TIME_PRESETS.map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => onUpdatePrefs({ ...prefs, scheduledTime: tp, lastFiredDateKey: '' })}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                      prefs.scheduledTime === tp
                        ? 'bg-[#0D5EAF] border-[#0D5EAF] text-white'
                        : 'bg-white dark:bg-[#0B1D36] border-slate-200 dark:border-[#163256] text-slate-700 dark:text-slate-200 hover:bg-sky-50 dark:hover:bg-[#082F5E]'
                    }`}
                  >
                    {tp}
                  </button>
                ))}
              </div>
            </div>

            {/* OS / Lock-Screen Permission Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#163256]">
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <Bell className="w-4 h-4 text-[#0D5EAF] dark:text-sky-400 shrink-0" />
                <span>
                  {permState === 'granted'
                    ? isAr
                      ? 'إشعارات شريط الهاتف وشاشة القفل مفعّلة ✓'
                      : 'Phone bar & lock-screen notifications allowed ✓'
                    : isAr
                    ? 'اسمح بالإشعارات لتظهر في شريط الهاتف الأعلى وعلى شاشة القفل بالنغمة'
                    : 'Allow notifications so alerts appear in status bar & lock screen with sound'}
                </span>
              </div>
              {permState !== 'granted' && permState !== 'unsupported' && (
                <button
                  type="button"
                  onClick={handleEnableSystemPerm}
                  className="px-3 py-1.5 rounded-lg bg-[#0D5EAF] hover:bg-[#0A4A8B] text-white text-[11px] font-bold cursor-pointer"
                >
                  {isAr ? 'تفعيل إذن الهاتف' : 'Allow Phone Alerts'}
                </button>
              )}
            </div>
          </div>

          {/* City & Reminder Focus Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-[#082F5E] dark:text-slate-200 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400" />
                <span>{isAr ? 'المدينة لتقرير الطقس والزيارة:' : 'Destination City:'}</span>
              </label>
              <input
                type="text"
                value={prefs.city}
                onChange={(e) => onUpdatePrefs({ ...prefs, city: e.target.value })}
                placeholder="Athens"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#061325] text-xs font-semibold text-[#082F5E] dark:text-white"
              />
              <div className="flex flex-wrap gap-1.5">
                {CITY_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdatePrefs({ ...prefs, city: c })}
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                      prefs.city.toLowerCase() === c.toLowerCase()
                        ? 'bg-sky-100 dark:bg-[#082F5E] border-[#0D5EAF] text-[#0D5EAF] dark:text-sky-300'
                        : 'bg-slate-50 dark:bg-[#061325] border-slate-200 dark:border-[#163256] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-[#082F5E] dark:text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>{isAr ? 'التذكير اليومي:' : 'Daily Reminder:'}</span>
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'both', label: isAr ? 'معلم + مطعم' : 'Both' },
                    { id: 'landmark', label: isAr ? 'معلم' : 'Landmark' },
                    { id: 'restaurant', label: isAr ? 'مطعم' : 'Restaurant' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdatePrefs({ ...prefs, reminderType: opt.id })}
                    className={`px-2 py-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      prefs.reminderType === opt.id
                        ? 'bg-[#0D5EAF] border-[#0D5EAF] text-white'
                        : 'bg-white dark:bg-[#061325] border-slate-200 dark:border-[#163256] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={prefs.customPlaceName || ''}
                onChange={(e) => onUpdatePrefs({ ...prefs, customPlaceName: e.target.value })}
                placeholder={
                  isAr ? 'اسم معلم أو مطعم محدد (اختياري)...' : 'Specific place name (optional)...'
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#061325] text-xs text-[#082F5E] dark:text-white"
              />
              {favorites.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {favorites.slice(0, 3).map((fav) => (
                    <button
                      key={fav.id}
                      type="button"
                      onClick={() => onUpdatePrefs({ ...prefs, customPlaceName: fav.name })}
                      className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[10px] font-bold text-amber-800 dark:text-amber-300 truncate max-w-[140px] cursor-pointer"
                    >
                      + {fav.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Health Profile Link for Custom Meal Notification */}
          <div className="p-3.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <HeartPulse className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs min-w-0">
                <p className="font-bold text-emerald-950 dark:text-emerald-200">
                  {isAr ? 'إشعار الطعام للحالة الصحية:' : 'Health Food Alert:'}
                </p>
                <p className="text-[11px] text-emerald-800 dark:text-emerald-300 mt-0.5">
                  {hasHealthConfig
                    ? isAr
                      ? `مضبوط (${[...(healthProfile.conditions || []), healthProfile.allergiesOrNotes].filter(Boolean).join(' · ')}) — سيُرسل اقتراح الأكل المناسب في إشعار الهاتف.`
                      : `Configured (${[...(healthProfile.conditions || []), healthProfile.allergiesOrNotes].filter(Boolean).join(' · ')}) — safe dish recommendation included in your push alert.`
                    : isAr
                    ? 'اضبط حالتك الصحية ليصلك في الإشعار اقتراح نوع الأكل المناسب لحالتك.'
                    : 'Set your health profile to include tailored safe meal recommendations in your push alert.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenHealthSettings();
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0 cursor-pointer"
            >
              {hasHealthConfig
                ? isAr
                  ? 'تعديل الحالة'
                  : 'Edit Health'
                : isAr
                ? 'ضبط الحالة الصحية'
                : 'Set Health'}
            </button>
          </div>

          {/* Send Test Notification Directly to Phone Status Bar / Lock Screen */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleSendTestPush()}
              disabled={isGenerating}
              className="w-full py-3 px-5 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {isGenerating ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Send className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isGenerating
                  ? isAr
                    ? 'جاري الإرسال لشريط الهاتف...'
                    : 'Sending to Phone Notification Bar...'
                  : isAr
                  ? 'إرسال إشعار تجريبي لشريط الهاتف وشاشة القفل الآن'
                  : 'Send Test Push to Phone Bar & Lock Screen'}
              </span>
            </button>

            {statusFeedback && (
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center justify-center gap-1.5 text-center">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{statusFeedback}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
