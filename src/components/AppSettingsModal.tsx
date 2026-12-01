import React, { useEffect, useState } from 'react';
import {
  DailyNotificationPrefs,
  FavoriteItem,
  HealthProfile,
  Language,
  Theme,
  User,
} from '../types';
import {
  changeCurrentUserPassword,
  isAdminEmail,
  sendCurrentUserPasswordResetEmail,
} from '../firebase';
import {
  SUPPORTED_LANGUAGES,
  useUiTranslation,
} from '../hooks/useTranslatedContent';
import {
  getSystemNotificationPermissionStatus,
  requestSystemNotificationPermission,
} from '../utils/dailyNotifications';
import {
  AlertCircle,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Globe,
  HeartPulse,
  KeyRound,
  Loader2,
  LogOut,
  MailCheck,
  MapPin,
  Moon,
  Send,
  Settings,
  Shield,
  Sparkles,
  Sun,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';

export type AppSettingsSection = 'account' | 'notifications' | 'security' | 'preferences';

interface AppSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSection?: AppSettingsSection;
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
  theme: Theme;
  onToggleTheme: () => void;
  user: User | null;
  onOpenPremium: () => void;
  onOpenSubscriberDashboard?: () => void;
  pendingSubscribersCount?: number;
  onOpenHealthSettings: () => void;
  healthProfile: HealthProfile;
  dailyPrefs: DailyNotificationPrefs;
  onUpdateDailyPrefs: (next: DailyNotificationPrefs) => void;
  favorites: FavoriteItem[];
  isGeneratingBriefing: boolean;
  onTriggerTestNotification: () => Promise<boolean>;
  onSignOut: () => void;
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

export const AppSettingsModal: React.FC<AppSettingsModalProps> = ({
  isOpen,
  onClose,
  initialSection = 'account',
  currentLang,
  onLanguageChange,
  theme,
  onToggleTheme,
  user,
  onOpenPremium,
  onOpenSubscriberDashboard,
  pendingSubscribersCount = 0,
  onOpenHealthSettings,
  healthProfile,
  dailyPrefs,
  onUpdateDailyPrefs,
  favorites,
  isGeneratingBriefing,
  onTriggerTestNotification,
  onSignOut,
}) => {
  const { t } = useUiTranslation(currentLang);
  const isAr = String(currentLang || '').toLowerCase().startsWith('ar');

  const [section, setSection] = useState<AppSettingsSection>(initialSection);

  // Notifications state
  const [permState, setPermState] = useState<string>('default');
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);

  // Password change state
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  // Custom language input
  const [customLangInput, setCustomLangInput] = useState('');
  const [copiedUid, setCopiedUid] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
      setPwdError(null);
      setPwdSuccess(null);
      setNotifFeedback(null);
      void getSystemNotificationPermissionStatus().then((st) => setPermState(st));
    }
  }, [isOpen, initialSection]);

  if (!isOpen) return null;

  const isVerifiedAdmin = Boolean(
    user && !user.isGuest && user.isAdmin && user.emailVerified !== false && isAdminEmail(user.email)
  );
  const trialsLeft = Math.max(0, Math.min(2, Number(user?.searchesRemaining ?? 0)));
  const hasHealthConfig =
    (healthProfile?.conditions?.length || 0) > 0 || Boolean(healthProfile?.allergiesOrNotes?.trim());

  const formatDate = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(isAr ? 'ar-EG' : 'en-GB', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const getDaysRemaining = (iso?: string | null): number | null => {
    if (!iso) return null;
    const ms = new Date(iso).getTime();
    if (!Number.isFinite(ms)) return null;
    return Math.ceil((ms - Date.now()) / 86400000);
  };

  const formatPlanLabel = (plan?: string) => {
    if (plan === 'weekly_pass') return isAr ? 'باقة 7 أيام (€9.99)' : '7-Day Pass (€9.99)';
    if (plan === 'annual') return isAr ? 'الباقة السنوية (€50)' : 'Annual VIP (€50)';
    if (plan === 'monthly') return isAr ? 'الباقة الشهرية (€5)' : 'Monthly VIP (€5)';
    return isAr ? 'حساب تجريبي مجاني' : 'Free Trial';
  };

  const mainDaysLeft = getDaysRemaining(user?.planExpiresAt);
  const wellnessDaysLeft = getDaysRemaining(user?.wellnessAddonExpiresAt);

  const handleCopyUid = () => {
    if (!user?.uid) return;
    navigator.clipboard?.writeText(user.uid).then(() => {
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 1800);
    }).catch(() => {});
  };

  const handleToggleNotifEnabled = async (nextEnabled: boolean) => {
    if (nextEnabled && permState !== 'granted' && permState !== 'unsupported') {
      const res = await requestSystemNotificationPermission();
      setPermState(res);
    }
    onUpdateDailyPrefs({ ...dailyPrefs, enabled: nextEnabled });
    setNotifFeedback(
      nextEnabled
        ? isAr
          ? `تم ضبط الإشعار اليومي الساعة ${dailyPrefs.scheduledTime} ليصل إلى شريط الهاتف وشاشة القفل بالنغمة.`
          : `Daily alert scheduled for ${dailyPrefs.scheduledTime} on phone status bar & lock screen.`
        : isAr
        ? 'تم إيقاف الإشعارات اليومية.'
        : 'Daily notifications paused.'
    );
  };

  const handleEnableSystemPerm = async () => {
    const res = await requestSystemNotificationPermission();
    setPermState(res);
    setNotifFeedback(
      res === 'granted'
        ? isAr
          ? 'تم تفعيل إشعارات شريط الهاتف وشاشة القفل بالنغمة ✓'
          : 'Phone bar & lock-screen alerts with sound enabled ✓'
        : isAr
        ? 'تأكد من السماح بالإشعارات من إعدادات الهاتف ليظهر على شاشة القفل.'
        : 'Please allow notifications in phone settings so alerts appear on lock screen.'
    );
  };

  const handleSendTestPush = async () => {
    if (permState !== 'granted') {
      const asked = await requestSystemNotificationPermission();
      setPermState(asked);
    }
    const ok = await onTriggerTestNotification();
    setNotifFeedback(
      ok
        ? isAr
          ? 'تم إرسال الإشعار إلى شريط الهاتف العلوي بالنغمة ✓'
          : 'Notification sent to your phone top bar & lock screen with sound ✓'
        : isAr
        ? 'يرجى تفعيل إذن الإشعارات أعلاه أولاً ليظهر في شريط الهاتف.'
        : 'Please allow notification permission above so it appears in your phone status bar.'
    );
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (!currentPwd) {
      setPwdError(isAr ? 'أدخل كلمة المرور الحالية أولاً.' : 'Please enter your current password.');
      return;
    }
    if (newPwd.length < 6) {
      setPwdError(
        isAr ? 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.' : 'New password must be at least 6 characters.'
      );
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError(isAr ? 'كلمتا المرور الجديدتان غير متطابقتين.' : 'New passwords do not match.');
      return;
    }
    if (newPwd === currentPwd) {
      setPwdError(
        isAr ? 'كلمة المرور الجديدة يجب أن تختلف عن الحالية.' : 'New password must differ from current password.'
      );
      return;
    }

    setPwdBusy(true);
    try {
      await changeCurrentUserPassword(currentPwd, newPwd);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setPwdSuccess(
        isAr ? 'تم تغيير كلمة المرور بنجاح ✓' : 'Password updated successfully ✓'
      );
    } catch (err: any) {
      const code = String(err?.code || err?.message || '');
      if (code.includes('wrong-password') || code.includes('invalid-credential')) {
        setPwdError(isAr ? 'كلمة المرور الحالية غير صحيحة.' : 'Current password is incorrect.');
      } else if (code.includes('PASSWORD_PROVIDER_REQUIRED')) {
        setPwdError(
          isAr
            ? 'هذا الحساب مسجل عبر Google ولا يملك كلمة مرور تقليدية. يمكنك إرسال رابط تعيين كلمة مرور لبريدك أدناه.'
            : 'This account uses Google Sign-In. You can request a password setup link below.'
        );
      } else if (code.includes('too-many-requests')) {
        setPwdError(
          isAr ? 'محاولات كثيرة جداً. انتظر قليلاً ثم أعد المحاولة.' : 'Too many attempts. Please try again later.'
        );
      } else {
        setPwdError(
          isAr ? 'تعذر تحديث كلمة المرور. تأكد من اتصالك وأعد المحاولة.' : 'Could not update password. Please retry.'
        );
      }
    } finally {
      setPwdBusy(false);
    }
  };

  const handleSendResetLink = async () => {
    setPwdBusy(true);
    setPwdError(null);
    setPwdSuccess(null);
    try {
      await sendCurrentUserPasswordResetEmail();
      setPwdSuccess(
        isAr
          ? `تم إرسال رابط تغيير/تعيين كلمة المرور إلى بريدك (${user?.email}) ✓`
          : `Password reset link sent to ${user?.email} ✓`
      );
    } catch {
      setPwdError(isAr ? 'تعذر إرسال رابط التغيير حالياً.' : 'Failed to send reset link right now.');
    } finally {
      setPwdBusy(false);
    }
  };

  const handleApplyCustomLang = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customLangInput.trim();
    if (!cleaned) return;
    onLanguageChange(cleaned);
    setCustomLangInput('');
  };

  const tabs: { id: AppSettingsSection; label: string; icon: React.ReactNode }[] = [
    {
      id: 'account',
      label: isAr ? 'تفاصيل المشترك' : 'Subscriber',
      icon: <UserIcon className="w-3.5 h-3.5" />,
    },
    {
      id: 'notifications',
      label: isAr ? 'الإشعارات' : 'Alerts',
      icon: dailyPrefs.enabled ? <BellRing className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />,
    },
    {
      id: 'security',
      label: isAr ? 'كلمة المرور' : 'Password',
      icon: <KeyRound className="w-3.5 h-3.5" />,
    },
    {
      id: 'preferences',
      label: isAr ? 'المظهر واللغة' : 'Display & Lang',
      icon: <Globe className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto print:hidden"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-2xl bg-white dark:bg-[#0B1D36] rounded-2xl shadow-2xl border border-slate-200 dark:border-[#163256] overflow-hidden my-4 max-h-[92dvh] flex flex-col">
        <div className="aegean-meander-border w-full shrink-0" />

        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#163256] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-100 dark:bg-[#082F5E] text-[#0D5EAF] dark:text-sky-300 flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#082F5E] dark:text-white truncate">
                {isAr ? 'إعدادات التطبيق وحساب المشترك' : 'App Settings & Subscriber Profile'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {user?.email || (isAr ? 'إدارة الحساب، التنبيهات، كلمة المرور والمظهر' : 'Manage account, alerts, security & display')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="px-4 py-2 bg-[#F7FAFE] dark:bg-[#061325] border-b border-slate-200 dark:border-[#163256] flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0">
          {tabs.map((tab) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0D5EAF] text-white shadow-xs'
                    : 'bg-white dark:bg-[#0B1D36] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#163256] hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* SECTION 1: FULL SUBSCRIBER DASHBOARD DETAILS */}
          {section === 'account' && user && (
            <div className="space-y-4">
              {/* Subscriber Summary Banner */}
              <div className="p-3.5 rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 text-xs font-extrabold ${
                      isVerifiedAdmin
                        ? 'bg-emerald-700'
                        : user.isPremium
                        ? 'bg-[#0D5EAF]'
                        : user.approvalStatus === 'rejected'
                        ? 'bg-rose-600'
                        : 'bg-amber-600'
                    }`}
                  >
                    {isVerifiedAdmin ? (
                      <Shield className="w-4 h-4" />
                    ) : user.isPremium ? (
                      <Crown className="w-4 h-4 text-amber-300" />
                    ) : (
                      (user.name || user.email || 'U').slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#082F5E] dark:text-white truncate">
                      {user.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {user.email}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                      isVerifiedAdmin || user.isPremium
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                        : user.approvalStatus === 'rejected'
                        ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                        : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {isVerifiedAdmin
                      ? isAr
                        ? 'حساب الإدارة ∞'
                        : 'Admin ∞'
                      : user.isPremium
                      ? isAr
                        ? 'مشترك VIP مفعّل'
                        : 'Active VIP'
                      : user.approvalStatus === 'rejected'
                      ? isAr
                        ? 'موقوف'
                        : 'Suspended'
                      : isAr
                      ? 'تجريبي / بانتظار التفعيل'
                      : 'Trial / Pending'}
                  </span>
                  {user.emailVerified !== false && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-[#0D5EAF] dark:text-sky-300 text-[10px] font-bold">
                      <MailCheck className="w-3 h-3" />
                      <span>{isAr ? 'بريد موثق' : 'Verified'}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Complete Subscriber Details Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'الباقة الحالية' : 'Current Plan'}
                  </p>
                  <p className="text-xs font-bold text-[#082F5E] dark:text-white mt-0.5">
                    {isVerifiedAdmin ? (isAr ? 'إدارة غير محدودة' : 'Admin Unlimited') : formatPlanLabel(user.subscriptionPlan)}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'الباقة المطلوبة' : 'Requested Plan'}
                  </p>
                  <p className="text-xs font-bold text-[#082F5E] dark:text-white mt-0.5">
                    {formatPlanLabel(user.requestedPlan)}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'عمليات البحث المتبقية' : 'Searches Remaining'}
                  </p>
                  <p className="text-xs font-bold text-[#0D5EAF] dark:text-sky-300 mt-0.5 tabular-nums">
                    {isVerifiedAdmin || user.isPremium ? (isAr ? 'غير محدود (∞)' : 'Unlimited (∞)') : `${trialsLeft} / 2`}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'انتهاء الاشتراك الرئيسي' : 'Subscription Expiry'}
                  </p>
                  <p className="text-xs font-bold text-[#082F5E] dark:text-white mt-0.5 tabular-nums">
                    {isVerifiedAdmin
                      ? isAr
                        ? 'دائم (بدون انتهاء)'
                        : 'Lifetime'
                      : user.planExpiresAt
                      ? `${formatDate(user.planExpiresAt)}${
                          mainDaysLeft !== null
                            ? mainDaysLeft <= 0
                              ? isAr
                                ? ' (منتهي)'
                                : ' (Expired)'
                              : isAr
                              ? ` (${mainDaysLeft} يوم)`
                              : ` (${mainDaysLeft}d)`
                            : ''
                        }`
                      : '—'}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'خطة الصحة والوزن (€3)' : 'Wellness Add-On (€3)'}
                  </p>
                  <p
                    className={`text-xs font-bold mt-0.5 ${
                      user.wellnessAddonActive
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : user.wellnessAddonRequested
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {user.wellnessAddonActive
                      ? isAr
                        ? `مفعّلة${wellnessDaysLeft !== null ? ` (${wellnessDaysLeft} يوم)` : ''}`
                        : `Active${wellnessDaysLeft !== null ? ` (${wellnessDaysLeft}d)` : ''}`
                      : user.wellnessAddonRequested
                      ? isAr
                        ? 'بانتظار التفعيل'
                        : 'Requested'
                      : isAr
                      ? 'غير مفعّلة'
                      : 'Inactive'}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'تاريخ التفعيل' : 'Approved Date'}
                  </p>
                  <p className="text-xs font-bold text-[#082F5E] dark:text-white mt-0.5 tabular-nums">
                    {formatDate(user.approvedAt)}
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256] col-span-2 sm:col-span-2">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'معرّف المشترك (UID)' : 'Subscriber UID'}
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                      {user.uid}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyUid}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      {copiedUid ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedUid ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
                    </button>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
                  <p className="text-[10px] text-slate-400 font-semibold">
                    {isAr ? 'الملف الصحي' : 'Health Profile'}
                  </p>
                  <p className="text-xs font-bold text-[#082F5E] dark:text-white mt-0.5 truncate">
                    {hasHealthConfig
                      ? isAr
                        ? `مضبوط (${healthProfile.conditions.length})`
                        : `Set (${healthProfile.conditions.length})`
                      : isAr
                      ? 'غير مضبوط'
                      : 'Not set'}
                  </p>
                </div>
              </div>

              {user.paymentNote && (
                <div className="p-2.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-[11px] text-[#082F5E] dark:text-sky-200">
                  <span className="font-bold">{isAr ? 'ملاحظة الاشتراك: ' : 'Subscription Note: '}</span>
                  <span>{user.paymentNote}</span>
                </div>
              )}

              {/* Account Action Shortcuts */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {isVerifiedAdmin && onOpenSubscriberDashboard && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSubscriberDashboard();
                    }}
                    className="flex-1 min-w-[180px] py-2.5 px-3.5 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Users className="w-4 h-4" />
                    <span>{isAr ? 'لوحة تحكم المشتركين' : 'Subscribers Dashboard'}</span>
                    {pendingSubscribersCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-extrabold tabular-nums">
                        {pendingSubscribersCount}
                      </span>
                    )}
                  </button>
                )}

                {!isVerifiedAdmin && !user.isPremium && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenPremium();
                    }}
                    className="flex-1 min-w-[180px] py-2.5 px-3.5 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Crown className="w-4 h-4 text-amber-300" />
                    <span>{t.monetization.upgradeButton}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenHealthSettings();
                  }}
                  className="py-2.5 px-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <HeartPulse className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>{isAr ? 'تعديل الحالة الصحية' : 'Health Profile'}</span>
                </button>
              </div>
            </div>
          )}

          {/* SECTION 2: DAILY NOTIFICATIONS (BELL) — OS / LOCK SCREEN ONLY */}
          {section === 'notifications' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#082F5E] dark:text-white">
                      {isAr ? 'الإشعارات اليومية في شريط الهاتف وشاشة القفل' : 'Daily Phone & Lock-Screen Alerts'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isAr
                        ? `الطقس + تذكير الزيارة + اقتراح وجبة الحالة الصحية الساعة ${dailyPrefs.scheduledTime}`
                        : `Weather + visit reminder + health meal tip at ${dailyPrefs.scheduledTime}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleNotifEnabled(!dailyPrefs.enabled)}
                    className={`px-3.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                      dailyPrefs.enabled
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {dailyPrefs.enabled ? (isAr ? 'مفعّل ✓' : 'Enabled ✓') : isAr ? 'تشغيل' : 'Enable'}
                  </button>
                </div>

                {/* Scheduled Time */}
                <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-[#163256]">
                  <label className="text-[11px] font-bold text-[#082F5E] dark:text-slate-200 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400" />
                    <span>{isAr ? 'الساعة المحددة يومياً:' : 'Daily Alert Time:'}</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="time"
                      value={dailyPrefs.scheduledTime}
                      onChange={(e) =>
                        onUpdateDailyPrefs({
                          ...dailyPrefs,
                          scheduledTime: e.target.value || '08:00',
                          lastFiredDateKey: '',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs font-bold text-[#082F5E] dark:text-white"
                    />
                    {TIME_PRESETS.map((tp) => (
                      <button
                        key={tp}
                        type="button"
                        onClick={() =>
                          onUpdateDailyPrefs({ ...dailyPrefs, scheduledTime: tp, lastFiredDateKey: '' })
                        }
                        className={`px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer ${
                          dailyPrefs.scheduledTime === tp
                            ? 'bg-[#0D5EAF] border-[#0D5EAF] text-white'
                            : 'bg-white dark:bg-[#0B1D36] border-slate-200 dark:border-[#163256] text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {tp}
                      </button>
                    ))}
                  </div>
                </div>

                {/* OS Permission */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#163256]">
                  <span className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Bell className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400 shrink-0" />
                    <span>
                      {permState === 'granted'
                        ? isAr
                          ? 'إشعارات شريط الهاتف وشاشة القفل بالنغمة مفعّلة ✓'
                          : 'System bar & lock-screen sound alerts allowed ✓'
                        : isAr
                        ? 'اسمح بالإشعارات لتظهر فوق في شريط الهاتف وشاشة القفل'
                        : 'Allow OS notifications for phone bar & lock screen'}
                    </span>
                  </span>
                  {permState !== 'granted' && permState !== 'unsupported' && (
                    <button
                      type="button"
                      onClick={handleEnableSystemPerm}
                      className="px-2.5 py-1 rounded-lg bg-[#0D5EAF] text-white text-[11px] font-bold cursor-pointer"
                    >
                      {isAr ? 'تفعيل الإذن' : 'Allow'}
                    </button>
                  )}
                </div>
              </div>

              {/* City & Reminder Focus */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-[#082F5E] dark:text-slate-200 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400" />
                    <span>{isAr ? 'المدينة للطقس والزيارة:' : 'City:'}</span>
                  </label>
                  <input
                    type="text"
                    value={dailyPrefs.city}
                    onChange={(e) => onUpdateDailyPrefs({ ...dailyPrefs, city: e.target.value })}
                    placeholder="Athens"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#061325] text-xs font-semibold text-[#082F5E] dark:text-white"
                  />
                  <div className="flex flex-wrap gap-1">
                    {CITY_PRESETS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => onUpdateDailyPrefs({ ...dailyPrefs, city: c })}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer ${
                          dailyPrefs.city.toLowerCase() === c.toLowerCase()
                            ? 'bg-sky-100 dark:bg-[#082F5E] border-[#0D5EAF] text-[#0D5EAF] dark:text-sky-300'
                            : 'bg-slate-50 dark:bg-[#061325] border-slate-200 dark:border-[#163256] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-[#082F5E] dark:text-slate-200 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>{isAr ? 'نوع التذكير اليومي:' : 'Reminder Type:'}</span>
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'both', label: isAr ? 'معلم+مطعم' : 'Both' },
                        { id: 'landmark', label: isAr ? 'معلم' : 'Landmark' },
                        { id: 'restaurant', label: isAr ? 'مطعم' : 'Dining' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateDailyPrefs({ ...dailyPrefs, reminderType: opt.id })}
                        className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border cursor-pointer ${
                          dailyPrefs.reminderType === opt.id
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
                    value={dailyPrefs.customPlaceName || ''}
                    onChange={(e) =>
                      onUpdateDailyPrefs({ ...dailyPrefs, customPlaceName: e.target.value })
                    }
                    placeholder={isAr ? 'معلم أو مطعم محدد (اختياري)...' : 'Specific place (optional)...'}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#061325] text-xs text-[#082F5E] dark:text-white"
                  />
                  {favorites.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {favorites.slice(0, 3).map((fav) => (
                        <button
                          key={fav.id}
                          type="button"
                          onClick={() =>
                            onUpdateDailyPrefs({ ...dailyPrefs, customPlaceName: fav.name })
                          }
                          className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[10px] font-bold text-amber-800 dark:text-amber-300 truncate max-w-[130px] cursor-pointer"
                        >
                          + {fav.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleSendTestPush()}
                disabled={isGeneratingBriefing}
                className="w-full py-2.5 px-4 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {isGeneratingBriefing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  {isAr
                    ? 'إرسال إشعار تجريبي لشريط الهاتف وشاشة القفل الآن'
                    : 'Send Test Push to Phone Bar & Lock Screen'}
                </span>
              </button>

              {notifFeedback && (
                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 text-center">
                  {notifFeedback}
                </p>
              )}
            </div>
          )}

          {/* SECTION 3: PASSWORD CHANGE */}
          {section === 'security' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] space-y-3">
                <div>
                  <h3 className="text-xs font-bold text-[#082F5E] dark:text-white">
                    {isAr ? 'تبديل كلمة المرور' : 'Change Password'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {isAr
                      ? 'أدخل كلمة المرور الحالية ثم اختر كلمة مرور جديدة قوية لحماية حسابك.'
                      : 'Enter your current password and choose a new password (min 6 characters).'}
                  </p>
                </div>

                <form onSubmit={handlePasswordSubmit} className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                      {isAr ? 'كلمة المرور الحالية' : 'Current Password'}
                    </label>
                    <div className="relative">
                      <input
                        type={showCurrentPwd ? 'text' : 'password'}
                        value={currentPwd}
                        onChange={(e) => setCurrentPwd(e.target.value)}
                        autoComplete="current-password"
                        className="w-full px-3 py-2 pe-9 rounded-lg border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs text-[#082F5E] dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPwd((v) => !v)}
                        className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        aria-label="Toggle visibility"
                      >
                        {showCurrentPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                        {isAr ? 'كلمة المرور الجديدة' : 'New Password'}
                      </label>
                      <div className="relative">
                        <input
                          type={showNewPwd ? 'text' : 'password'}
                          value={newPwd}
                          onChange={(e) => setNewPwd(e.target.value)}
                          autoComplete="new-password"
                          className="w-full px-3 py-2 pe-9 rounded-lg border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs text-[#082F5E] dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPwd((v) => !v)}
                          className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                          aria-label="Toggle visibility"
                        >
                          {showNewPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                        {isAr ? 'تأكيد كلمة المرور الجديدة' : 'Confirm New Password'}
                      </label>
                      <input
                        type={showNewPwd ? 'text' : 'password'}
                        value={confirmPwd}
                        onChange={(e) => setConfirmPwd(e.target.value)}
                        autoComplete="new-password"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs text-[#082F5E] dark:text-white"
                      />
                    </div>
                  </div>

                  {pwdError && (
                    <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{pwdError}</span>
                    </p>
                  )}

                  {pwdSuccess && (
                    <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{pwdSuccess}</span>
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={pwdBusy}
                      className="px-4 py-2 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {pwdBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                      <span>{isAr ? 'حفظ كلمة المرور الجديدة' : 'Update Password'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={pwdBusy}
                      onClick={() => void handleSendResetLink()}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-[11px] font-semibold text-[#0D5EAF] dark:text-sky-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {isAr ? 'إرسال رابط تغيير للإيميل' : 'Email Reset Link'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* SECTION 4: THEME, LANGUAGE & HEALTH */}
          {section === 'preferences' && (
            <div className="space-y-4">
              {/* Theme Switch */}
              <div className="p-3.5 rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {theme === 'dark' ? (
                    <Moon className="w-4 h-4 text-sky-400" />
                  ) : (
                    <Sun className="w-4 h-4 text-amber-500" />
                  )}
                  <div>
                    <p className="text-xs font-bold text-[#082F5E] dark:text-white">
                      {isAr ? 'مظهر التطبيق' : 'App Theme'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {theme === 'dark'
                        ? isAr
                          ? 'الوضع الليلي مفعّل'
                          : 'Dark Mode Active'
                        : isAr
                        ? 'الوضع النهاري مفعّل'
                        : 'Light Mode Active'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="px-3 py-1.5 rounded-lg bg-[#0D5EAF] text-white text-[11px] font-bold cursor-pointer"
                >
                  {theme === 'dark'
                    ? isAr
                      ? 'تبديل للنهاري'
                      : 'Switch Light'
                    : isAr
                    ? 'تبديل لليلي'
                    : 'Switch Dark'}
                </button>
              </div>

              {/* Language Selection */}
              <div className="p-3.5 rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] space-y-2.5">
                <p className="text-xs font-bold text-[#082F5E] dark:text-white flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400" />
                  <span>{isAr ? 'لغة التطبيق' : 'Application Language'}</span>
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => onLanguageChange(lang.code)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-between border cursor-pointer ${
                        currentLang.toLowerCase() === lang.code
                          ? 'bg-[#0D5EAF] border-[#0D5EAF] text-white'
                          : 'bg-white dark:bg-[#0B1D36] border-slate-200 dark:border-[#163256] text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="truncate">{lang.nativeName}</span>
                      {currentLang.toLowerCase() === lang.code && <Check className="w-3 h-3 shrink-0" />}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleApplyCustomLang} className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    value={customLangInput}
                    onChange={(e) => setCustomLangInput(e.target.value)}
                    placeholder={t.navbar.customLanguagePlaceholder}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs text-[#082F5E] dark:text-white"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-[#0D5EAF] text-white text-[11px] font-bold cursor-pointer"
                  >
                    {t.navbar.applyLanguageBtn}
                  </button>
                </form>
              </div>

              {/* Health & Sign Out Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenHealthSettings();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <HeartPulse className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>{t.healthProfile?.menuBtn || (isAr ? 'الملف الصحي والحساسية' : 'Health Profile')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSignOut();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t.auth.signOut}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
