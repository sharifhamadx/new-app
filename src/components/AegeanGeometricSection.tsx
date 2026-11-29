import React from 'react';
import { BrandLogoMark } from './BrandLogo';

/**
 * Geometric stepped-square and sweeping curve linework pattern on midnight navy (#0D1526),
 * directly inspired by the attached AEGEA visual direction screenshots.
 */
export const DarkNavyGeometricBackdrop: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div
    className={`relative overflow-hidden bg-[#0D1526] text-white ${className}`}
  >
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full select-none"
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <pattern
          id="aegea-geometric-tiles"
          width="280"
          height="280"
          patternUnits="userSpaceOnUse"
        >
          {/* Stepped square mosaic cluster */}
          <g stroke="#E2E8F0" strokeOpacity="0.08" strokeWidth="1.2" fill="none">
            <rect x="28" y="34" width="16" height="16" rx="2.5" />
            <rect x="48" y="54" width="16" height="16" rx="2.5" />
            <path d="M56 26 H84 V54 H104 V80 H72 V54 H56 Z" />
            <rect x="148" y="128" width="14" height="14" rx="2" />
            <path d="M168 112 H194 V138 H212 V164 H182 V138 H168 Z" />
            <rect x="218" y="168" width="16" height="16" rx="2.5" />
            <rect x="44" y="198" width="16" height="16" rx="2.5" />
            <path d="M72 214 H106 V246 H130 V268 H88 V246 H72 Z" />
            {/* Sweeping geometric arc outlines */}
            <path d="M-20 88 H74 A54 54 0 0 1 74 196 H-20 Z" />
            <path d="M210 18 H300 V116 H210 A48 48 0 0 1 210 18 Z" />
            <path d="M135 280 A65 65 0 0 1 265 280" />
          </g>
        </pattern>
        <radialGradient id="aegea-hero-glow" cx="50%" cy="62%" r="55%">
          <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.16" />
          <stop offset="55%" stopColor="#0EA5E9" stopOpacity="0.07" />
          <stop offset="100%" stopColor="#0D1526" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#aegea-geometric-tiles)" />
      <rect width="100%" height="100%" fill="url(#aegea-hero-glow)" />
    </svg>

    <div className="relative z-10">{children}</div>
  </div>
);

/**
 * 3-square stepped sky/indigo motif accent.
 */
export const ThreeSquareMotif: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 44 26"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`w-10 h-6 shrink-0 ${className}`}
    aria-hidden="true"
  >
    <rect x="2" y="9" width="6.5" height="6.5" rx="1.6" fill="#38BDF8" />
    <rect x="13" y="2" width="7.5" height="7.5" rx="1.8" fill="#38BDF8" />
    <rect x="13" y="14.5" width="7.5" height="7.5" rx="1.8" fill="#60A5FA" />
    <rect x="26" y="4" width="14" height="14" rx="3" fill="#6366F1" />
  </svg>
);

/**
 * Centered circular crisp white crest medallion framed by concentric sky-blue & indigo orbital arcs.
 */
export const OrbitalLogoMedallion: React.FC<{
  sizeClass?: string;
}> = ({ sizeClass = 'w-36 h-36 sm:w-52 sm:h-52' }) => (
  <div className="relative inline-flex items-center justify-center p-5 sm:p-9 max-w-full">
    {/* Concentric Orbital Arc Rings */}
    <svg
      viewBox="0 0 260 260"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      <circle
        cx="130"
        cy="130"
        r="122"
        stroke="#38BDF8"
        strokeOpacity="0.18"
        strokeWidth="1.25"
      />
      <path
        d="M 48 64 A 106 106 0 0 1 182 37"
        stroke="#38BDF8"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeOpacity="0.9"
      />
      <path
        d="M 222 100 A 98 98 0 0 1 174 218"
        stroke="#0EA5E9"
        strokeWidth="3"
        strokeLinecap="round"
        strokeOpacity="0.8"
      />
      <path
        d="M 42 168 A 96 96 0 0 0 112 224"
        stroke="#6366F1"
        strokeWidth="3"
        strokeLinecap="round"
        strokeOpacity="0.7"
      />
      <circle
        cx="130"
        cy="130"
        r="102"
        stroke="#60A5FA"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
    </svg>

    {/* Pure White Circular Medallion */}
    <div
      className={`relative flex flex-col items-center justify-center rounded-full bg-white shadow-[0_20px_50px_rgba(14,165,233,0.22)] ring-4 ring-sky-400/20 ${sizeClass}`}
    >
      <BrandLogoMark className="w-16 h-16 sm:w-20 sm:h-20" />
      <span className="mt-1.5 font-editorial text-xl sm:text-2xl font-extrabold tracking-tight text-[#082F5E]">
        AEGEA
      </span>
      <span className="text-[10px] font-bold tracking-widest uppercase text-[#0D5EAF]">
        GREECE GUIDE
      </span>
    </div>
  </div>
);

export type FeatureTileColor =
  | 'cobalt'
  | 'indigo'
  | 'sky'
  | 'violet'
  | 'emerald'
  | 'rose';

const TILE_COLOR_CLASSES: Record<FeatureTileColor, string> = {
  cobalt: 'bg-[#2E5AAC]',
  indigo: 'bg-[#5B4B9E]',
  sky: 'bg-[#1D9BF0]',
  violet: 'bg-[#332E8F]',
  emerald: 'bg-[#059669]',
  rose: 'bg-[#E11D48]',
};

export const FeatureIconTile: React.FC<{
  color: FeatureTileColor;
  children: React.ReactNode;
}> = ({ color, children }) => (
  <div
    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 text-white shadow-sm ${TILE_COLOR_CLASSES[color]}`}
  >
    {children}
  </div>
);
