import React from 'react';
import { Language, ActiveTab } from '../types';
import { SUPPORTED_LANGUAGES, useUiTranslation } from '../hooks/useTranslatedContent';
import { apiUrl } from '../utils/apiBase';
import { DarkNavyGeometricBackdrop, ThreeSquareMotif } from './AegeanGeometricSection';
import { Mail, Shield, User, Building2, MessageCircle } from 'lucide-react';

interface FooterProps {
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
  onTabChange: (tab: ActiveTab) => void;
}

export const Footer: React.FC<FooterProps> = ({
  currentLang,
  onLanguageChange,
  onTabChange,
}) => {
  const { t } = useUiTranslation(currentLang);
  const isAr = String(currentLang || '').toLowerCase().startsWith('ar');
  const whatsappUrl = apiUrl(`/api/subscribe-whatsapp?topic=support&lang=${encodeURIComponent(currentLang)}`);

  const goToSecureContact = () => {
    onTabChange('about');
    window.setTimeout(() => {
      const formEl = document.getElementById('direct-contact-form');
      if (formEl) {
        formEl.scrollIntoView({ behavior: 'smooth' });
      }
    }, 120);
  };

  return (
    <footer className="print:hidden border-t border-[#1E3354]">
      {/* Dark Navy Geometric Contact CTA Block matching Screenshot 3 with Email & WhatsApp buttons */}
      <DarkNavyGeometricBackdrop className="py-12 sm:py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mx-auto text-center space-y-6">
          <div className="flex justify-center">
            <ThreeSquareMotif className="w-11 h-7" />
          </div>

          <div className="space-y-2.5">
            <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-white tracking-tight">
              {isAr ? 'تواصل معنا مباشرة' : 'Get in Touch Directly'}
            </h2>
            <p className="text-sm text-slate-300 max-w-lg mx-auto leading-relaxed">
              {isAr
                ? 'للدعم الفني، تفعيل الاشتراكات، أو الاستفسارات السياحية — فريق AEGEA في خدمتك.'
                : 'For instant assistance, VIP subscription help, or Greece travel inquiries — reach AEGEA directly.'}
            </p>
          </div>

          {/* Stacked Full-Width Outlined Contact Buttons (Email + WhatsApp) */}
          <div className="max-w-md mx-auto space-y-3 pt-1">
            <button
              type="button"
              onClick={goToSecureContact}
              className="w-full py-3.5 px-6 rounded-xl border border-sky-400/35 bg-[#0D1526]/70 hover:bg-sky-400/15 hover:border-sky-300 text-white font-bold text-sm flex items-center justify-center gap-3 transition-colors cursor-pointer"
            >
              <Mail className="w-4 h-4 text-sky-300 shrink-0" />
              <span>{isAr ? 'البريد الإلكتروني' : 'Email Support'}</span>
            </button>

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3.5 px-6 rounded-xl border border-sky-400/35 bg-[#0D1526]/70 hover:bg-emerald-500/15 hover:border-emerald-400 text-white font-bold text-sm flex items-center justify-center gap-3 transition-colors"
            >
              <MessageCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{isAr ? 'واتساب' : 'WhatsApp'}</span>
            </a>
          </div>

          {/* Quick Navigation & Languages */}
          <div className="pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-300">
            <div className="flex flex-wrap items-center justify-center gap-4 font-semibold">
              <button
                type="button"
                onClick={() => onTabChange('about')}
                className="hover:text-white transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <User className="w-3.5 h-3.5 text-sky-300" />
                <span>{t.footer.aboutLink}</span>
              </button>

              <button
                type="button"
                onClick={() => onTabChange('about')}
                className="hover:text-white transition-colors flex items-center gap-1.5 text-amber-300 cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>{t.footer.partnerLink}</span>
              </button>

              <button
                type="button"
                onClick={() => onTabChange('terms')}
                className="hover:text-white transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5 text-sky-300" />
                <span>{t.footer.legalLink}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {SUPPORTED_LANGUAGES.slice(0, 7).map((l) => (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => onLanguageChange(l.code)}
                  className={`px-2 py-1 rounded-lg uppercase tracking-wider text-[11px] font-bold transition-colors cursor-pointer ${
                    currentLang.toLowerCase() === l.code
                      ? 'bg-[#0D5EAF] text-white'
                      : 'bg-white/5 text-slate-300 hover:text-white'
                  }`}
                  title={l.nativeName}
                >
                  {l.code}
                </button>
              ))}
            </div>
          </div>
        </div>
      </DarkNavyGeometricBackdrop>

      {/* Bottom Solid Dark Copyright Bar */}
      <div className="bg-[#070E1A] text-slate-400 py-5 px-4 text-center text-[11px] border-t border-white/5 space-y-1">
        <p className="font-semibold text-slate-300">{t.footer.developedBy}</p>
        <p>{t.footer.allRightsReserved}</p>
      </div>
    </footer>
  );
};
