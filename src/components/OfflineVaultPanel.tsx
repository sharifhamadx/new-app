import React, { useState, useEffect } from 'react';
import { Language, OfflineVaultEntry } from '../types';
import {
  deleteOfflineVaultEntry,
  listOfflineVaultEntries,
} from '../utils/tripSharingAndOffline';
import {
  WifiOff,
  Trash2,
  FolderOpen,
  Calendar,
  MapPin,
  HeartPulse,
  Compass,
  Printer,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface OfflineVaultPanelProps {
  currentLang: Language;
  onOpenGuideEntry?: (entry: OfflineVaultEntry) => void;
  refreshSignal?: number;
}

export const OfflineVaultPanel: React.FC<OfflineVaultPanelProps> = ({
  currentLang,
  onOpenGuideEntry,
  refreshSignal = 0,
}) => {
  const isAr = String(currentLang || '').toLowerCase().startsWith('ar');
  const [entries, setEntries] = useState<OfflineVaultEntry[]>(() => listOfflineVaultEntries());
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    setEntries(listOfflineVaultEntries());
  }, [refreshSignal]);

  const handleDelete = (id: string) => {
    const next = deleteOfflineVaultEntry(id);
    setEntries(next);
    if (expandedId === id) setExpandedId(null);
  };

  const formatDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(isAr ? 'ar-EG' : 'en-GB', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <div className="bg-white dark:bg-[#0B1D36] rounded-2xl border border-slate-200 dark:border-[#163256] p-5 sm:p-7 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#5B4B9E] text-white flex items-center justify-center shrink-0">
            <WifiOff className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-editorial text-lg sm:text-xl font-bold text-[#082F5E] dark:text-white">
              {isAr ? 'خزنة الرحلات والجداول المحفوظة أوفلاين (مجاناً)' : 'Offline Saved Trips & Schedules Vault (Free)'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {isAr
                ? 'تصفّح خطط سفرك ومطاعمك وجداولك الصحية المحفوظة حتى بدون اتصال بالإنترنت في الجزر اليونانية'
                : 'Access your saved guides, itineraries, and meal plans anytime on Greek islands even without signal'}
            </p>
          </div>
        </div>
        <span className="text-xs font-bold text-[#082F5E] dark:text-sky-300 tabular-nums px-3 py-1.5 rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256]">
          {entries.length} {isAr ? 'محفوظ' : 'Saved'}
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="p-6 rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] text-center space-y-1.5">
          <p className="text-sm font-bold text-[#082F5E] dark:text-white">
            {isAr ? 'الخزنة الأوفلاين فارغة حالياً' : 'Your Offline Vault is currently empty'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isAr
              ? 'بعد أي بحث أو إنشاء جدول رحلة صحية، اضغط «حفظ في الخزنة أوفلاين» لتخزينه هنا مجاناً.'
              : 'After searching or creating a wellness schedule, tap "Save Offline to Vault" to keep it here for offline reading.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => {
            const isExpanded = expandedId === entry.id;
            const isWellness = entry.kind === 'wellness';
            return (
              <div
                key={entry.id}
                className="rounded-xl bg-[#F7FAFE] dark:bg-[#061325] border border-slate-200 dark:border-[#163256] overflow-hidden"
              >
                <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 text-white ${
                        isWellness ? 'bg-[#059669]' : 'bg-[#2E5AAC]'
                      }`}
                    >
                      {isWellness ? <HeartPulse className="w-4 h-4" /> : <Compass className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#082F5E] dark:text-white truncate">
                        {entry.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-[#0D5EAF]" />
                          {entry.destination}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {formatDate(entry.savedAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {entry.kind === 'guide' && onOpenGuideEntry && (
                      <button
                        type="button"
                        onClick={() => onOpenGuideEntry(entry)}
                        className="px-3 py-1.5 rounded-lg bg-[#0D5EAF] hover:bg-[#0A4A8B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>{isAr ? 'فتح الدليل' : 'Open Guide'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#0B1D36] border border-slate-200 dark:border-[#163256] text-xs font-bold text-[#082F5E] dark:text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{isExpanded ? (isAr ? 'إخفاء' : 'Hide') : isAr ? 'عرض أوفلاين' : 'View Offline'}</span>
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(entry.id)}
                      className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      title={isAr ? 'حذف من الخزنة' : 'Remove'}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-200 dark:border-[#163256] bg-white dark:bg-[#0B1D36] space-y-3 text-xs">
                    {entry.kind === 'guide' && entry.guideData && (
                      <div className="space-y-3">
                        <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                          {entry.guideData.result.summary}
                        </p>
                        {entry.guideData.result.tavernas?.length > 0 && (
                          <div>
                            <p className="font-bold text-[#082F5E] dark:text-sky-300 mb-1">
                              {isAr ? 'المطاعم المحفوظة:' : 'Saved Restaurants & Tavernas:'}
                            </p>
                            <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                              {entry.guideData.result.tavernas.slice(0, 4).map((t) => (
                                <li key={t.id}>
                                  • <strong>{t.name}</strong> — {t.location} ({t.priceLevel})
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {entry.guideData.itinerary?.days && entry.guideData.itinerary.days.length > 0 && (
                          <div>
                            <p className="font-bold text-[#082F5E] dark:text-sky-300 mb-1">
                              {isAr ? 'البرنامج اليومي المحفوظ:' : 'Saved Itinerary Days:'}
                            </p>
                            <div className="space-y-1.5">
                              {entry.guideData.itinerary.days.map((d) => (
                                <div key={d.dayNumber} className="p-2.5 rounded-lg bg-[#F7FAFE] dark:bg-[#061325]">
                                  <strong>#{d.dayNumber} {d.title}</strong> — {d.lunchTaverna} · {d.dinnerAndStay}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {entry.kind === 'wellness' && entry.wellnessData && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-emerald-700 dark:text-emerald-400">
                            {entry.wellnessData.weightProjectionLabel} ({entry.wellnessData.recommendedDailyCalories} kcal/day)
                          </p>
                          <button
                            type="button"
                            onClick={() => window.print()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#061325] text-[#082F5E] dark:text-sky-300 font-bold cursor-pointer print:hidden"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>{isAr ? 'طباعة' : 'Print'}</span>
                          </button>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                          {entry.wellnessData.summary}
                        </p>
                        <div className="space-y-2">
                          {entry.wellnessData.days.map((day) => (
                            <div key={day.dayNumber} className="p-3 rounded-lg bg-[#F7FAFE] dark:bg-[#061325] space-y-1">
                              <p className="font-bold text-[#082F5E] dark:text-white">
                                #{day.dayNumber}: {day.dayTitle} ({day.totalDailyCalories} kcal)
                              </p>
                              <p className="text-slate-600 dark:text-slate-300">
                                {day.meals.map((m) => `${m.mealType}: ${m.dishName} (${m.venueOrSetting})`).join(' · ')}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
