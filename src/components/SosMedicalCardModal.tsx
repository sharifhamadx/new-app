import React, { useState, useEffect } from 'react';
import { HealthConditionId, HealthProfile, Language, SosMedicalProfile } from '../types';
import {
  GREECE_EMERGENCY_NUMBERS,
  loadSosMedicalProfile,
  saveSosMedicalProfile,
} from '../utils/tripSharingAndOffline';
import { useUiTranslation } from '../hooks/useTranslatedContent';
import {
  X,
  ShieldAlert,
  PhoneCall,
  Volume2,
  HeartPulse,
  Printer,
  Check,
  UserCheck,
  Droplet,
} from 'lucide-react';

interface SosMedicalCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: Language;
  healthProfile: HealthProfile;
  onOpenHealthSettings?: () => void;
}

interface BilingualPhrase {
  id: string;
  greek: string;
  phonetic: string;
  ar: string;
  en: string;
  el: string;
  highlightFor?: HealthConditionId[];
}

const GREEK_SOS_PHRASES: BilingualPhrase[] = [
  {
    id: 'ambulance',
    greek: 'Παρακαλώ καλέστε ασθενοφόρο (166), χρειάζομαι ιατρική βοήθεια.',
    phonetic: 'Parakalo kaleste asthenoforo (166), chreiazomai iatriki voitheia.',
    ar: 'من فضلك اتصل بالإسعاف (166)، أحتاج إلى مساعدة طبية عاجلة.',
    en: 'Please call an ambulance (166), I need medical help.',
    el: 'Παρακαλώ καλέστε ασθενοφόρο (166), χρειάζομαι ιατρική βοήθεια.',
  },
  {
    id: 'pharmacy',
    greek: 'Πού είναι το πιο κοντινό εφημερεύον φαρμακείο;',
    phonetic: 'Pou einai to pio kontino efimerevon farmakeio?',
    ar: 'أين أقرب صيدلية مناوبة الآن؟',
    en: 'Where is the nearest open on-duty pharmacy?',
    el: 'Πού είναι το πιο κοντινό εφημερεύον φαρμακείο;',
  },
  {
    id: 'diabetes',
    greek: 'Έχω διαβήτη. Χρειάζομαι φαγητό χωρίς ζάχαρη.',
    phonetic: 'Echo diaviti. Chreiazomai fagito choris zachari.',
    ar: 'لديّ سكري. أحتاج طعاماً بدون سكر.',
    en: 'I have diabetes. I need food without sugar.',
    el: 'Έχω διαβήτη. Χρειάζομαι φαγητό χωρίς ζάχαρη.',
    highlightFor: ['diabetes'],
  },
  {
    id: 'hypertension',
    greek: 'Έχω υπέρταση, παρακαλώ μαγειρέψτε χωρίς καθόλου αλάτι.',
    phonetic: 'Echo ypertasi, parakalo mageirepste choris katholou alati.',
    ar: 'لديّ ارتفاع ضغط الدم، من فضلك بدون أي ملح.',
    en: 'I have high blood pressure, please cook without salt.',
    el: 'Έχω υπέρταση, παρακαλώ μαγειρέψτε χωρίς καθόλου αλάτι.',
    highlightFor: ['hypertension', 'heart_healthy'],
  },
  {
    id: 'nut_allergy',
    greek: 'Έχω σοβαρή αλλεργία στους ξηρούς καρπούς και τα φιστίκια.',
    phonetic: 'Echo sovari allergia stous xirous karpous kai ta fistikia.',
    ar: 'لديّ حساسية شديدة من المكسرات والفول السوداني.',
    en: 'I have a severe nut and peanut allergy.',
    el: 'Έχω σοβαρή αλλεργία στους ξηρούς καρπούς και τα φιστίκια.',
    highlightFor: ['nut_allergy'],
  },
  {
    id: 'seafood_allergy',
    greek: 'Έχω σοβαρή αλλεργία στα θαλασσινά και τα οστρακοειδή.',
    phonetic: 'Echo sovari allergia sta thalassina kai ta ostrakoeidi.',
    ar: 'لديّ حساسية شديدة من المأكولات البحرية والمحار.',
    en: 'I have a severe seafood and shellfish allergy.',
    el: 'Έχω σοβαρή αλλεργία στα θαλασσινά και τα οστρακοειδή.',
    highlightFor: ['seafood_allergy'],
  },
  {
    id: 'gluten',
    greek: 'Έχω κοιλιοκάκη. Το φαγητό πρέπει να είναι αυστηρά χωρίς γλουτένη.',
    phonetic: 'Echo koiliokaki. To fagito prepei na einai afstira choris glouteni.',
    ar: 'لديّ حساسية غلوتين (سيلياك). يجب أن يكون الطعام خالياً تماماً من الغلوتين.',
    en: 'I have celiac disease. Food must be strictly gluten-free.',
    el: 'Έχω κοιλιοκάκη. Το φαγητό πρέπει να είναι αυστηρά χωρίς γλουτένη.',
    highlightFor: ['celiac_gluten_free'],
  },
  {
    id: 'halal',
    greek: 'Δεν τρώω καθόλου χοιρινό κρέας ή αλκοόλ, παρακαλώ.',
    phonetic: 'Den troo katholou choirino kreas i alkool, parakalo.',
    ar: 'لا أتناول لحم الخنزير أو الكحول نهائياً (حلال)، من فضلك.',
    en: 'I do not eat pork or consume alcohol (Halal), please.',
    el: 'Δεν τρώω καθόλου χοιρινό κρέας ή αλκοόλ, παρακαλώ.',
    highlightFor: ['halal'],
  },
  {
    id: 'lactose',
    greek: 'Έχω δυσανεξία στη λακτόζη, χωρίς γάλα ή τυρί παρακαλώ.',
    phonetic: 'Echo dysanexia sti laktozi, choris gala i tyri parakalo.',
    ar: 'لديّ حساسية من اللاكتوز، بدون حليب أو جبن من فضلك.',
    en: 'I am lactose intolerant, no milk or cheese please.',
    el: 'Έχω δυσανεξία στη λακτόζη, χωρίς γάλα ή τυρί παρακαλώ.',
    highlightFor: ['lactose_free'],
  },
];

const BLOOD_TYPES = ['', 'O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];

export const SosMedicalCardModal: React.FC<SosMedicalCardModalProps> = ({
  isOpen,
  onClose,
  currentLang,
  healthProfile,
  onOpenHealthSettings,
}) => {
  const { t } = useUiTranslation(currentLang);
  const isAr = String(currentLang || '').toLowerCase().startsWith('ar');
  const isEl = String(currentLang || '').toLowerCase().startsWith('el');
  const condLabels = (t.healthProfile?.conditions || {}) as Record<string, string>;

  const [sosData, setSosData] = useState<SosMedicalProfile>(() => loadSosMedicalProfile());
  const [savedToast, setSavedToast] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSosData(loadSosMedicalProfile());
      setSavedToast(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSaveSos = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = saveSosMedicalProfile(sosData);
    setSosData(saved);
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 2600);
  };

  const speakGreekPhrase = (id: string, greekText: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(greekText);
    utt.lang = 'el-GR';
    utt.rate = 0.88;
    utt.onstart = () => setSpeakingId(id);
    utt.onend = () => setSpeakingId(null);
    utt.onerror = () => setSpeakingId(null);
    window.speechSynthesis.speak(utt);
  };

  const activeConditionSet = new Set(healthProfile.conditions || []);

  // Sort phrases so user's active health conditions appear first
  const sortedPhrases = [...GREEK_SOS_PHRASES].sort((a, b) => {
    const aMatch = (a.highlightFor || []).some((c) => activeConditionSet.has(c)) ? 1 : 0;
    const bMatch = (b.highlightFor || []).some((c) => activeConditionSet.has(c)) ? 1 : 0;
    return bMatch - aMatch;
  });

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-3xl bg-white dark:bg-[#0B1D36] rounded-2xl shadow-2xl border border-rose-200 dark:border-rose-900/60 overflow-hidden my-6">
        {/* Top Emergency Header */}
        <div className="bg-rose-700 text-white px-6 py-4 flex items-center justify-between gap-4 print:bg-rose-700">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                {isAr
                  ? 'بطاقة الطوارئ الطبية والترجمة الفورية باليونانية (SOS)'
                  : isEl
                  ? 'Κάρτα Ιατρικής Έκτακτης Ανάγκης (SOS)'
                  : 'Medical Emergency & Greek Translation SOS Card'}
              </h2>
              <p className="text-xs text-rose-100 mt-0.5">
                {isAr
                  ? 'تعمل أوفلاين مجاناً — أظهرها أو شغّل الصوت اليوناني للصيدلي أو الطبيب أو المطعم فوراً'
                  : 'Works 100% offline & free — show or play Greek audio to any doctor, pharmacist, or waiter'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-white/85 hover:text-white hover:bg-white/15 transition-colors cursor-pointer print:hidden"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* Quick Emergency Dial Numbers in Greece */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-bold text-[#082F5E] dark:text-white">
                {isAr ? 'أرقام الطوارئ الرسمية في اليونان (اتصال مباشر)' : 'Official Greece Emergency Numbers'}
              </h3>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#061325] hover:bg-slate-200 dark:hover:bg-[#082F5E] text-xs font-bold text-[#082F5E] dark:text-sky-300 cursor-pointer print:hidden"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{isAr ? 'طباعة / حفظ البطاقة' : 'Print / Save Card'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {GREECE_EMERGENCY_NUMBERS.map((item) => (
                <a
                  key={item.number}
                  href={`tel:${item.number}`}
                  className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-colors flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-base font-extrabold text-rose-700 dark:text-rose-400 tabular-nums">
                      {item.number}
                    </p>
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 leading-tight">
                      {t.matchmaker?.liveTools?.[item.key] || item.key}
                    </p>
                  </div>
                  <PhoneCall className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                </a>
              ))}
            </div>
          </div>

          {/* Synced Health Conditions & Allergies + Personal Emergency Fields */}
          <div className="p-4 sm:p-5 rounded-2xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#082F5E] dark:text-white">
                <HeartPulse className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  {isAr ? 'بياناتك الصحية المتزامنة على هذا الجهاز' : 'Synced Personal Medical Info (Offline-Ready)'}
                </span>
              </div>
              {onOpenHealthSettings && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenHealthSettings();
                  }}
                  className="text-xs font-bold text-[#0D5EAF] dark:text-sky-300 hover:underline cursor-pointer print:hidden"
                >
                  {isAr ? 'تعديل الحالات الصحية ←' : 'Edit Health Profile →'}
                </button>
              )}
            </div>

            {healthProfile.conditions.length > 0 || healthProfile.allergiesOrNotes ? (
              <div className="space-y-2 text-xs">
                {healthProfile.conditions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {healthProfile.conditions.map((cid) => (
                      <span
                        key={cid}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        {condLabels[cid] || cid}
                      </span>
                    ))}
                  </div>
                )}
                {healthProfile.allergiesOrNotes && (
                  <p className="text-slate-700 dark:text-slate-200 font-medium">
                    <strong className="text-rose-700 dark:text-rose-400">
                      {isAr ? 'ملاحظات الحساسية:' : 'Notes / Allergies:'}
                    </strong>{' '}
                    {healthProfile.allergiesOrNotes}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAr
                  ? 'لم تحدد حالات صحية بعد — يمكنك إضافتها من ملفك الصحي لتظهر بارزة هنا وفي الترجمة اليونانية.'
                  : 'No chronic conditions selected yet — add them in your Health Profile to highlight them automatically.'}
              </p>
            )}

            <form onSubmit={handleSaveSos} className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-[#163256]">
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 mb-1">
                  <Droplet className="w-3 h-3 text-rose-500" />
                  <span>{isAr ? 'فصيلة الدم (Blood Type)' : 'Blood Type'}</span>
                </label>
                <select
                  value={sosData.bloodType}
                  onChange={(e) => setSosData((p) => ({ ...p, bloodType: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs font-bold text-[#082F5E] dark:text-white cursor-pointer"
                >
                  {BLOOD_TYPES.map((bt) => (
                    <option key={bt || 'none'} value={bt}>
                      {bt || (isAr ? 'غير محدد' : 'Not set')}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 mb-1">
                  <UserCheck className="w-3 h-3 text-[#0D5EAF]" />
                  <span>{isAr ? 'اسم شخص للطوارئ' : 'Emergency Contact Name'}</span>
                </label>
                <input
                  type="text"
                  value={sosData.emergencyContactName}
                  onChange={(e) => setSosData((p) => ({ ...p, emergencyContactName: e.target.value }))}
                  placeholder={isAr ? 'مثلاً: أحمد' : 'e.g. Family contact'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs text-[#082F5E] dark:text-white"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 mb-1">
                  <PhoneCall className="w-3 h-3 text-emerald-600" />
                  <span>{isAr ? 'رقم هاتف الطوارئ' : 'Emergency Phone'}</span>
                </label>
                <input
                  type="tel"
                  value={sosData.emergencyContactPhone}
                  onChange={(e) => setSosData((p) => ({ ...p, emergencyContactPhone: e.target.value }))}
                  placeholder="+30 ..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs text-[#082F5E] dark:text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <input
                  type="text"
                  value={sosData.medications}
                  onChange={(e) => setSosData((p) => ({ ...p, medications: e.target.value }))}
                  placeholder={isAr ? 'الأدوية الحالية أو رقم التأمين الصحي...' : 'Current daily medications or travel insurance ID...'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] text-xs text-[#082F5E] dark:text-white"
                />
              </div>

              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer print:hidden"
              >
                {savedToast ? <Check className="w-3.5 h-3.5" /> : <HeartPulse className="w-3.5 h-3.5" />}
                <span>
                  {savedToast
                    ? isAr
                      ? 'تم الحفظ أوفلاين!'
                      : 'Saved Offline!'
                    : isAr
                    ? 'حفظ بالهاتف أوفلاين'
                    : 'Save SOS Card'}
                </span>
              </button>
            </form>
          </div>

          {/* Bilingual Show & Speak Greek Cards */}
          <div className="space-y-3">
            <h3 className="text-xs sm:text-sm font-bold text-[#082F5E] dark:text-white">
              {isAr
                ? 'بطاقات عرض ونطق باليونانية للمستشفى والصيدلية والمطعم'
                : 'Show & Speak Greek Emergency & Allergy Phrases'}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {sortedPhrases.map((item) => {
                const isHighlighted = (item.highlightFor || []).some((c) => activeConditionSet.has(c));
                const isSpeaking = speakingId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`p-4 rounded-xl border space-y-2 ${
                      isHighlighted
                        ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700'
                        : 'bg-white dark:bg-[#061325] border-slate-200 dark:border-[#163256]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold text-[#082F5E] dark:text-white leading-snug">
                        {item.greek}
                      </p>
                      <button
                        type="button"
                        onClick={() => speakGreekPhrase(item.id, item.greek)}
                        className={`p-2 rounded-lg shrink-0 transition-colors cursor-pointer print:hidden ${
                          isSpeaking
                            ? 'bg-rose-600 text-white'
                            : 'bg-sky-50 dark:bg-[#0B1D36] text-[#0D5EAF] dark:text-sky-300 hover:bg-sky-100'
                        }`}
                        title={isAr ? 'استمع بالنطق اليوناني' : 'Speak in Greek'}
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-[11px] font-mono text-sky-700 dark:text-sky-400">
                      {item.phonetic}
                    </p>
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {isAr ? item.ar : isEl ? item.el : item.en}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
