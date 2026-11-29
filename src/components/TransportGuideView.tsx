import React, { useState } from 'react';
import { Language, TransportGuideResult } from '../types';
import { apiFetch } from '../utils/sessionClient';
import { DarkNavyGeometricBackdrop, FeatureIconTile, ThreeSquareMotif } from './AegeanGeometricSection';
import {
  Ship,
  TrainFront,
  Bus,
  CarTaxiFront,
  PlaneLanding,
  Navigation,
  ExternalLink,
  Loader2,
  AlertCircle,
  Clock,
  Euro,
  MapPin,
  Sparkles,
} from 'lucide-react';

interface TransportGuideViewProps {
  currentLang: Language;
}

const HUB_OPTIONS = [
  'Athens Airport (ATH)',
  'Athens City Center (Syntagma)',
  'Piraeus Port',
  'Rafina Port',
  'Thessaloniki',
  'Santorini (Thira)',
  'Mykonos',
  'Heraklion, Crete',
  'Chania, Crete',
  'Paros',
  'Naxos',
  'Rhodes',
  'Corfu',
  'Nafplio',
  'Delphi',
  'Meteora (Kalabaka)',
];

const QUICK_CHEAT_SHEETS = [
  {
    id: 'athens-airport',
    color: 'sky' as const,
    icon: PlaneLanding,
    titleAr: 'من مطار أثينا إلى المركز أو الميناء',
    titleEn: 'Athens Airport → Center / Piraeus Port',
    descAr: 'مترو الخط الأزرق 3 كل 36 دقيقة (9€ · 40 دقيقة لـ Syntagma) أو حافلة X95/X96 طوال 24 ساعة (5.50€).',
    descEn: 'Metro Line 3 every 36 min (€9, ~40m to Syntagma) or 24/7 Express Bus X95/X96 (€5.50).',
    officialUrl: 'https://www.oasa.gr/en/',
  },
  {
    id: 'ferries',
    color: 'cobalt' as const,
    icon: Ship,
    titleAr: 'عبارات الجزر (بيريوس / رافينا)',
    titleEn: 'Greek Island Ferries (Piraeus / Rafina)',
    descAr: 'عبارات سريعة وكلاسيكية إلى سانتوريني، ميكونوس، باروس، ناكسوس، كريت ورودس عبر Blue Star وSeaJets.',
    descEn: 'High-speed & conventional ferries to Santorini, Mykonos, Paros, Naxos, Crete & Rhodes via Blue Star & SeaJets.',
    officialUrl: 'https://www.ferryhopper.com/en/',
  },
  {
    id: 'ktel-trains',
    color: 'indigo' as const,
    icon: Bus,
    titleAr: 'حافلات المدن (KTEL) والقطارات',
    titleEn: 'Intercity Buses (KTEL) & Trains',
    descAr: 'حافلات KTEL مريحة تربط أثينا بنافبليو ودلفي والبلوبونيز، وقطار Hellenic Train إلى سالونيك وميتيورا.',
    descEn: 'KTEL coaches connect Athens with Nafplio, Delphi & Peloponnese; Hellenic Train serves Thessaloniki & Kalabaka.',
    officialUrl: 'https://www.hellenictrain.gr/en',
  },
  {
    id: 'taxi-apps',
    color: 'emerald' as const,
    icon: CarTaxiFront,
    titleAr: 'التاكسي وتطبيقات النقل الرسمية',
    titleEn: 'Verified Taxi & Ride Apps',
    descAr: 'استخدم تطبيق Freenow أو Uber Taxi لتجنب تسعيرة عشوائية — التاكسي الرسمي في أثينا أصفر بعداد رسمي.',
    descEn: 'Use Freenow or Uber Taxi for metered rides and upfront routes — official Athens taxis are yellow with meters.',
    officialUrl: 'https://www.free-now.com/gr-en/',
  },
];

export const TransportGuideView: React.FC<TransportGuideViewProps> = ({ currentLang }) => {
  const isAr = String(currentLang || '').toLowerCase().startsWith('ar');
  const isEl = String(currentLang || '').toLowerCase().startsWith('el');

  const [fromPlace, setFromPlace] = useState('Athens Airport (ATH)');
  const [toPlace, setToPlace] = useState('Santorini (Thira)');
  const [travelMode, setTravelMode] = useState<'all' | 'ferry' | 'metro_bus' | 'airport_transfer'>('all');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [guide, setGuide] = useState<TransportGuideResult | null>(null);

  const handlePlanRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromPlace.trim() || !toPlace.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/transport-guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromPlace.trim(),
          to: toPlace.trim(),
          travelMode,
          language: currentLang,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.guide) {
        throw new Error(data?.error || (isAr ? 'تعذر جلب مسارات المواصلات.' : 'Could not fetch transport routes.'));
      }
      setGuide(data.guide);
    } catch (err: any) {
      setErrorMsg(err?.message || (isAr ? 'حدث خطأ أثناء البحث.' : 'Transport route search failed.'));
    } finally {
      setLoading(false);
    }
  };

  const getModeIcon = (mode: string) => {
    switch (mode) {
      case 'ferry':
        return <Ship className="w-5 h-5 text-white" />;
      case 'metro':
      case 'train':
        return <TrainFront className="w-5 h-5 text-white" />;
      case 'taxi':
        return <CarTaxiFront className="w-5 h-5 text-white" />;
      default:
        return <Bus className="w-5 h-5 text-white" />;
    }
  };

  return (
    <div className="space-y-8 pb-16">
      {/* Dark Navy Geometric Header */}
      <DarkNavyGeometricBackdrop className="rounded-3xl border border-[#1E3354] p-6 sm:p-10 shadow-xl">
        <div className="max-w-3xl space-y-3">
          <div className="flex items-center gap-2.5 text-sky-300 text-xs font-bold">
            <ThreeSquareMotif className="w-8 h-5" />
            <span>
              {isAr ? 'مساعد التنقل والعبارات في اليونان (مجاني 100%)' : 'Greece Transit, Ferries & Airport Guide (100% Free)'}
            </span>
          </div>
          <h1 className="font-editorial text-2xl sm:text-4xl font-bold text-white leading-tight">
            {isAr ? 'خطّط مواصلاتك وعباراتك بين المدن والجزر اليونانية' : 'Navigate Greece: Ferries, Metro, KTEL Buses & Airport'}
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            {isAr
              ? 'تعرف على الميناء الصحيح (بيريوس أم رافينا)، خطوط المترو والحافلات الليلية، التكلفة التقريبية باليورو، وروابط الحجز الرسمية — مجاناً بالكامل.'
              : 'Find the right port (Piraeus vs Rafina), Metro & 24/7 airport buses, estimated Euro fares, and official booking portals — completely free.'}
          </p>
        </div>
      </DarkNavyGeometricBackdrop>

      {/* Route Planner Form */}
      <section className="bg-white dark:bg-[#0B1D36] rounded-2xl border border-slate-200 dark:border-[#163256] p-6 sm:p-8 space-y-5 shadow-xs">
        <form onSubmit={handlePlanRoute} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1.5">
                {isAr ? 'نقطة الانطلاق (من)' : isEl ? 'Αφετηρία' : 'From'}
              </label>
              <input
                list="aegea-transport-hubs"
                value={fromPlace}
                onChange={(e) => setFromPlace(e.target.value)}
                placeholder="Athens Airport / Syntagma / Piraeus..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#061325] text-sm text-[#082F5E] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0D5EAF]"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1.5">
                {isAr ? 'الوجهة (إلى)' : isEl ? 'Προορισμός' : 'To'}
              </label>
              <input
                list="aegea-transport-hubs"
                value={toPlace}
                onChange={(e) => setToPlace(e.target.value)}
                placeholder="Santorini / Mykonos / Nafplio..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#061325] text-sm text-[#082F5E] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0D5EAF]"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1.5">
                {isAr ? 'نوع المواصلات المفضل' : 'Preferred Mode'}
              </label>
              <select
                value={travelMode}
                onChange={(e) => setTravelMode(e.target.value as any)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#061325] text-sm text-[#082F5E] dark:text-white cursor-pointer"
              >
                <option value="all">{isAr ? 'كل الخيارات (عبارات + مترو + باص)' : 'All Options (Ferries + Metro + Bus)'}</option>
                <option value="ferry">{isAr ? 'العبارات والسفن البحرية' : 'Ferries & Island Boats'}</option>
                <option value="metro_bus">{isAr ? 'مترو وحافلات KTEL' : 'Metro & Intercity KTEL Bus'}</option>
                <option value="airport_transfer">{isAr ? 'النقل من وإلى المطار' : 'Airport Transfers'}</option>
              </select>
            </div>
          </div>

          <datalist id="aegea-transport-hubs">
            {HUB_OPTIONS.map((hub) => (
              <option key={hub} value={hub} />
            ))}
          </datalist>

          <button
            type="submit"
            disabled={loading}
            className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#0D5EAF] hover:bg-[#0A4A8B] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Navigation className="w-4 h-4" />}
            <span>
              {loading
                ? isAr
                  ? 'جاري تحليل أفضل المسارات والتكاليف...'
                  : 'Planning routes...'
                : isAr
                ? 'اعرض أفضل طرق الوصول والمواعيد (مجاني)'
                : 'Find Best Routes & Costs (Free)'}
            </span>
          </button>
        </form>

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* AI + Live Route Results */}
      {guide && (
        <section className="space-y-5">
          <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#0B1D36] border border-slate-200 dark:border-[#163256] space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#0D5EAF] dark:text-sky-300">
              <Sparkles className="w-4 h-4" />
              <span>{guide.from} → {guide.to}</span>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {guide.summary}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {guide.routes.map((route) => (
              <div
                key={route.id}
                className="p-5 rounded-2xl bg-white dark:bg-[#0B1D36] border border-slate-200 dark:border-[#163256] space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-[#0D5EAF] dark:text-sky-400">
                      {route.operator}
                    </p>
                    <h3 className="font-bold text-base text-[#082F5E] dark:text-white">
                      {route.routeTitle}
                    </h3>
                  </div>
                  <FeatureIconTile
                    color={route.mode === 'ferry' ? 'cobalt' : route.mode === 'taxi' ? 'emerald' : 'indigo'}
                  >
                    {getModeIcon(route.mode)}
                  </FeatureIconTile>
                </div>

                <div className="flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Clock className="w-3.5 h-3.5 text-[#0D5EAF]" />
                    {route.estimatedDuration}
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                    <Euro className="w-3.5 h-3.5" />
                    {route.estimatedCostEur}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-amber-600" />
                    {route.departurePoint} → {route.arrivalPoint}
                  </span>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <strong>{isAr ? 'المواعيد / التكرار:' : 'Schedule:'}</strong> {route.frequencyOrSchedule}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {route.practicalTip}
                </p>

                {route.bookingUrl && (
                  <a
                    href={route.bookingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D5EAF] dark:text-sky-300 hover:underline pt-1"
                  >
                    <span>{isAr ? 'فتح الموقع الرسمي للحجز والتذاكر' : 'Open Official Booking / Schedule'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            ))}
          </div>

          {guide.importantTips?.length > 0 && (
            <div className="p-5 rounded-2xl bg-sky-50/70 dark:bg-[#0B1D36] border border-sky-200 dark:border-[#163256] space-y-2 text-xs">
              <h3 className="font-bold text-sm text-[#082F5E] dark:text-white">
                {isAr ? 'نصائح ذهبية قبل الانطلاق' : 'Key Traveler Tips'}
              </h3>
              <ul className="space-y-1 text-slate-700 dark:text-slate-300">
                {guide.importantTips.map((tip, idx) => (
                  <li key={idx}>• {tip}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Offline Reference Cards Grid matching Reference Screenshot 2 */}
      <section className="space-y-4">
        <h2 className="font-editorial text-xl sm:text-2xl font-bold text-[#082F5E] dark:text-white">
          {isAr ? 'دليل المواصلات السريع (متاح أوفلاين دائماً)' : 'Quick Greece Transit Reference (Always Available Offline)'}
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {QUICK_CHEAT_SHEETS.map((card) => {
            const IconComp = card.icon;
            return (
              <div
                key={card.id}
                className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#0B1D36] border border-slate-200/80 dark:border-[#163256] shadow-xs flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <h3 className="font-bold text-base sm:text-lg text-[#082F5E] dark:text-white">
                      {isAr ? card.titleAr : card.titleEn}
                    </h3>
                    <FeatureIconTile color={card.color}>
                      <IconComp className="w-5 h-5" />
                    </FeatureIconTile>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {isAr ? card.descAr : card.descEn}
                  </p>
                </div>

                <div>
                  <a
                    href={card.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D5EAF] dark:text-sky-300 hover:underline"
                  >
                    <span>{isAr ? 'الموقع الرسمي' : 'Official Portal'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
