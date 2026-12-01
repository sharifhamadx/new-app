import React, { useState } from 'react';
import { Language, User, ActiveTab, HealthProfile } from '../types';
import { isAdminEmail } from '../firebase';
import { useUiTranslation } from '../hooks/useTranslatedContent';
import { BrandLockup } from './BrandLogo';
import { useAdaptiveViewport } from '../hooks/useAdaptiveViewport';
import { AppSettingsSection } from './AppSettingsModal';
import {
  Shield,
  Crown,
  LogOut,
  Clock,
  Menu,
  X,
  Languages,
  HeartPulse,
  Users,
  MailCheck,
  LogIn,
  ArrowLeft,
  ArrowRight,
  ShieldAlert,
  Settings,
  BellRing,
  KeyRound,
  User as UserIcon,
} from 'lucide-react';

interface NavbarProps {
  currentLang: Language;
  user: User | null;
  authReady: boolean;
  onOpenSignIn: () => void;
  onSignOut: () => void;
  onOpenPremium: () => void;
  onOpenSubscriberDashboard?: () => void;
  pendingSubscribersCount?: number;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  canGoBack?: boolean;
  onGoBack?: () => void;
  favoritesCount?: number;
  healthProfile?: HealthProfile;
  onOpenHealthSettings?: () => void;
  onOpenSosCard?: () => void;
  onOpenSettings?: (section?: AppSettingsSection) => void;
  dailyNotificationsEnabled?: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentLang,
  user,
  authReady,
  onOpenSignIn,
  onSignOut,
  onOpenPremium,
  onOpenSubscriberDashboard,
  pendingSubscribersCount = 0,
  activeTab,
  onTabChange,
  canGoBack = false,
  onGoBack,
  favoritesCount = 0,
  healthProfile,
  onOpenHealthSettings,
  onOpenSosCard,
  onOpenSettings,
  dailyNotificationsEnabled = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const { t } = useUiTranslation(currentLang);
  const { isCompactPhone } = useAdaptiveViewport();
  const isAr = String(currentLang || '').toLowerCase().startsWith('ar');
  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const primaryNavItems: { id: ActiveTab; label: string }[] = [
    { id: 'matchmaker', label: t.nav.matchmaker },
    { id: 'transport', label: isAr ? 'المواصلات والعبارات' : 'Ferries & Transit' },
    { id: 'wellness', label: t.nav.wellness || (isAr ? 'خطة الصحة والوزن' : 'Health & Weight Planner') },
    { id: 'explore', label: t.nav.explore },
    { id: 'dishes', label: t.nav.dishes },
    { id: 'hidden-gems', label: t.nav.hiddenGems },
    {
      id: 'favorites',
      label:
        favoritesCount > 0
          ? `${t.nav.favorites || 'Saved Trip'} (${favoritesCount})`
          : t.nav.favorites || 'Saved Trip',
    },
    { id: 'about', label: t.nav.about },
    { id: 'terms', label: t.nav.terms },
  ];

  const allNavItems: { id: ActiveTab; label: string; isTranslator?: boolean }[] = [
    ...primaryNavItems,
    { id: 'translator', label: t.nav.translator || 'Live Translator', isTranslator: true },
  ];

  const handleNavClick = (tab: ActiveTab) => {
    onTabChange(tab);
    setMenuOpen(false);
  };

  const isVerifiedAdmin = Boolean(
    user && !user.isGuest && user.isAdmin && user.emailVerified !== false && isAdminEmail(user.email)
  );
  const isSignedInAccount = Boolean(user && (!user.isGuest || user.isPremium || isVerifiedAdmin));
  const trialsLeft = Math.max(0, Math.min(2, Number(user?.searchesRemaining ?? 0)));
  const statusShortLabel = isVerifiedAdmin
    ? t.monetization.unlimitedValue || '∞'
    : user?.isPremium
    ? t.auth.approvedStatusLabel || (isAr ? 'مفعّل ∞' : 'Active ∞')
    : user && !user.isGuest
    ? user.emailVerified === false
      ? isAr
        ? 'تأكيد الإيميل'
        : 'Verify Email'
      : user.approvalStatus === 'rejected'
      ? t.auth.rejectedStatusLabel || (isAr ? 'موقوف' : 'Suspended')
      : trialsLeft > 0
      ? isAr
        ? `تجربة (${trialsLeft}/2)`
        : `Trial (${trialsLeft}/2)`
      : isAr
      ? 'انتهى التجريب'
      : 'Trial Ended'
    : isAr
    ? 'زائر'
    : 'Guest';

  const accountDisplayTitle = isVerifiedAdmin
    ? user?.name || t.monetization.adminRoleLabel
    : user?.isPremium
    ? user.name || t.monetization.vipUnlimitedLabel
    : user && !user.isGuest
    ? user.name || user.email
    : t.auth.guestExplorerName || (isAr ? 'متصفح زائر' : 'Guest Explorer');

  const healthCount =
    (healthProfile?.conditions?.length || 0) + (healthProfile?.allergiesOrNotes ? 1 : 0);

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#061325]/95 backdrop-blur-md border-b border-slate-200 dark:border-[#163256] transition-colors print:hidden">
      <div className="aegean-meander-border w-full" />
      <div className="aegea-adaptive-container relative">
        {/* Clean Minimalist Top Row: Brand + Account Summary + ☰ Menu (SOS & Settings inside ☰) */}
        <div className="flex items-center justify-between gap-2 h-12 sm:h-14">
          <button
            type="button"
            onClick={() => handleNavClick('matchmaker')}
            className="whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5EAF] rounded-lg py-0.5 min-w-0"
          >
            <BrandLockup
              brandName={t.navbar.brandShort}
              subtitle={isCompactPhone ? '' : t.navbar.brandSubtitle || 'Your Smart Guide'}
            />
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {canGoBack && onGoBack && (
              <button
                type="button"
                onClick={onGoBack}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-[#163256] bg-[#F7FAFE] dark:bg-[#0B1D36] hover:bg-sky-50 dark:hover:bg-[#082F5E] text-[11px] font-bold text-[#082F5E] dark:text-sky-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title={isAr ? 'رجوع للسابق' : 'Back'}
              >
                <BackArrow className="w-3 h-3 text-[#0D5EAF] dark:text-sky-400" />
                <span className="hidden sm:inline">{isAr ? 'رجوع' : 'Back'}</span>
              </button>
            )}

            {/* Account Summary Button -> Opens Subscriber Details inside App Settings */}
            {!authReady ? (
              <div className="w-20 h-8 rounded-lg bg-slate-100 dark:bg-[#0B1D36]" />
            ) : isSignedInAccount && user ? (
              <button
                type="button"
                onClick={() => onOpenSettings?.('account')}
                className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-[#0B1D36] border border-slate-200 dark:border-[#163256] transition-colors cursor-pointer"
                title={isAr ? 'تفاصيل المشترك وإعدادات الحساب' : 'Subscriber Details & Account'}
              >
                <div
                  className={`w-6 h-6 rounded-full text-white flex items-center justify-center shrink-0 ${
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
                    <Shield className="w-3 h-3" />
                  ) : user.isPremium ? (
                    <Crown className="w-3 h-3 text-amber-300" />
                  ) : user.emailVerified === false ? (
                    <MailCheck className="w-3 h-3" />
                  ) : (
                    <Clock className="w-3 h-3" />
                  )}
                </div>
                <div className="text-start hidden sm:block">
                  <p className="text-[11px] font-semibold text-[#082F5E] dark:text-white leading-tight truncate max-w-[110px]">
                    {accountDisplayTitle}
                  </p>
                  <p
                    className={`text-[10px] font-semibold leading-tight ${
                      isVerifiedAdmin || user.isPremium
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : user.approvalStatus === 'rejected'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {statusShortLabel}
                  </p>
                </div>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#0D5EAF] hover:bg-[#0A4A8B] text-white rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <LogIn className="w-3 h-3" />
                <span>{t.auth.signInWithGoogle}</span>
              </button>
            )}

            {/* Main ☰ Menu Button (Visible on ALL screen sizes; contains SOS, App Settings, Bell, Password, Theme, Language & Sections) */}
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[#082F5E] dark:text-slate-100 bg-slate-100/80 dark:bg-[#0B1D36] hover:bg-slate-200/80 dark:hover:bg-[#082F5E] border border-slate-200 dark:border-[#163256] rounded-lg transition-colors cursor-pointer"
              aria-label="Open application menu"
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              <span className="hidden sm:inline text-[11px] font-bold">
                {isAr ? 'القائمة' : 'Menu'}
              </span>
              {(pendingSubscribersCount > 0 || dailyNotificationsEnabled) && (
                <span
                  className={`w-2 h-2 rounded-full ${
                    pendingSubscribersCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
              )}
            </button>
          </div>
        </div>

        {/* Sleek Compact Navigation Strip */}
        <nav
          aria-label="Main Navigation"
          className="border-t border-slate-100 dark:border-[#163256] py-1 flex items-center justify-between gap-2 overflow-x-auto scrollbar-none"
        >
          <div className="flex items-center gap-3 sm:gap-4 shrink-0">
            {primaryNavItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  activeTab === item.id
                    ? 'border-[#0D5EAF] dark:border-sky-400 text-[#082F5E] dark:text-white font-bold'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-[#082F5E] dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => handleNavClick('translator')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
              activeTab === 'translator'
                ? 'bg-[#0D5EAF] border-[#0D5EAF] text-white'
                : 'bg-sky-50 dark:bg-[#0B1D36] border-[#0D5EAF]/25 dark:border-[#163256] text-[#0D5EAF] dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-[#082F5E]'
            }`}
          >
            <Languages className="w-3.5 h-3.5 shrink-0" />
            <span>{t.nav.translator || 'Live Translator'}</span>
          </button>
        </nav>

        {/* Organized ☰ Drawer Panel (SOS + App Settings + Subscriber Details + All Sections) */}
        {menuOpen && (
          <div className="py-3 border-t border-slate-200 dark:border-[#163256] space-y-3 sm:max-w-md sm:ms-auto">
            {/* Quick Controls Group: SOS + App Settings + Subscriber Dashboard */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {onOpenSosCard && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSosCard();
                  }}
                  className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>{isAr ? 'بطاقة الطوارئ الطبية SOS' : 'Medical SOS Card'}</span>
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/20">112</span>
                </button>
              )}

              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSettings('account');
                  }}
                  className="px-3 py-2 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] text-white text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Settings className="w-4 h-4 shrink-0" />
                    <span>{isAr ? 'إعدادات التطبيق' : 'App Settings'}</span>
                  </span>
                  <span className="text-[10px] text-sky-200">
                    {isAr ? 'كلمة السر · الجرس' : 'Alerts · Pass'}
                  </span>
                </button>
              )}
            </div>

            {/* Direct Settings Sub-Shortcuts inside ☰ */}
            {onOpenSettings && (
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSettings('account');
                  }}
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0B1D36] hover:bg-sky-50 dark:hover:bg-[#082F5E] border border-slate-200 dark:border-[#163256] text-[11px] font-semibold text-[#082F5E] dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <UserIcon className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400 shrink-0" />
                  <span className="truncate">{isAr ? 'تفاصيل المشترك' : 'Subscriber'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSettings('notifications');
                  }}
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0B1D36] hover:bg-sky-50 dark:hover:bg-[#082F5E] border border-slate-200 dark:border-[#163256] text-[11px] font-semibold text-[#082F5E] dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BellRing className={`w-3.5 h-3.5 shrink-0 ${dailyNotificationsEnabled ? 'text-emerald-600' : 'text-[#0D5EAF] dark:text-sky-400'}`} />
                  <span className="truncate">{isAr ? 'الإشعارات' : 'Alerts'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSettings('security');
                  }}
                  className="px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0B1D36] hover:bg-sky-50 dark:hover:bg-[#082F5E] border border-slate-200 dark:border-[#163256] text-[11px] font-semibold text-[#082F5E] dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#0D5EAF] dark:text-sky-400 shrink-0" />
                  <span className="truncate">{isAr ? 'كلمة المرور' : 'Password'}</span>
                </button>
              </div>
            )}

            {/* Health Profile & Admin Subscribers Dashboard & Upgrade */}
            <div className="flex flex-wrap gap-1.5">
              {onOpenHealthSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenHealthSettings();
                  }}
                  className="flex-1 min-w-[140px] px-3 py-2 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <HeartPulse className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="truncate">{t.healthProfile?.menuBtn || 'Health Profile'}</span>
                  </span>
                  {healthCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold tabular-nums">
                      {healthCount}
                    </span>
                  )}
                </button>
              )}

              {isVerifiedAdmin && onOpenSubscriberDashboard && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSubscriberDashboard();
                  }}
                  className="flex-1 min-w-[150px] px-3 py-2 rounded-xl bg-sky-50 dark:bg-[#082F5E] border border-[#0D5EAF]/30 text-[11px] font-bold text-[#0D5EAF] dark:text-sky-200 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{isAr ? 'داشبورت المشتركين' : 'Subscribers Panel'}</span>
                  </span>
                  {pendingSubscribersCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-extrabold tabular-nums">
                      {pendingSubscribersCount}
                    </span>
                  )}
                </button>
              )}

              {!isVerifiedAdmin && user && !user.isPremium && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenPremium();
                  }}
                  className="flex-1 min-w-[140px] px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-[11px] font-bold text-amber-800 dark:text-amber-300 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Crown className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.monetization.upgradeButton}</span>
                </button>
              )}
            </div>

            {/* App Sections Grid */}
            <nav className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100 dark:border-[#163256]">
              {allNavItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`px-2.5 py-2 text-[11px] font-semibold rounded-lg text-start whitespace-nowrap truncate transition-colors cursor-pointer flex items-center gap-1.5 ${
                    activeTab === item.id
                      ? 'bg-sky-50 dark:bg-[#082F5E] text-[#0D5EAF] dark:text-sky-300 font-bold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#0B1D36]'
                  }`}
                >
                  {item.isTranslator && (
                    <Languages className="w-3.5 h-3.5 shrink-0 text-[#0D5EAF] dark:text-sky-400" />
                  )}
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </nav>

            {/* Sign Out inside Menu */}
            {isSignedInAccount && (
              <div className="pt-2 border-t border-slate-100 dark:border-[#163256] flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSignOut();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-bold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t.auth.signOut}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
};
