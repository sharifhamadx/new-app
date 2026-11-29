import { useEffect, useState } from 'react';

export type DeviceTier =
  | 'compact-phone'
  | 'phone'
  | 'tablet'
  | 'laptop'
  | 'desktop-wide';

export interface AdaptiveViewportState {
  width: number;
  height: number;
  deviceTier: DeviceTier;
  isCompactPhone: boolean;
  isPhone: boolean;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isLandscape: boolean;
  isTouch: boolean;
}

function measureViewport(): AdaptiveViewportState {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 800,
      deviceTier: 'laptop',
      isCompactPhone: false,
      isPhone: false,
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      isLandscape: true,
      isTouch: false,
    };
  }

  const width = Math.round(window.visualViewport?.width || window.innerWidth || document.documentElement.clientWidth || 1024);
  const height = Math.round(window.visualViewport?.height || window.innerHeight || document.documentElement.clientHeight || 768);
  const isTouch =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window
      : false;

  let deviceTier: DeviceTier = 'laptop';
  if (width < 400) {
    deviceTier = 'compact-phone';
  } else if (width < 640) {
    deviceTier = 'phone';
  } else if (width < 1024) {
    deviceTier = 'tablet';
  } else if (width < 1440) {
    deviceTier = 'laptop';
  } else {
    deviceTier = 'desktop-wide';
  }

  return {
    width,
    height,
    deviceTier,
    isCompactPhone: deviceTier === 'compact-phone',
    isPhone: deviceTier === 'compact-phone' || deviceTier === 'phone',
    isMobile: width < 640,
    isTablet: deviceTier === 'tablet',
    isDesktop: width >= 1024,
    isLandscape: width > height,
    isTouch,
  };
}

function syncRootViewportVariables(state: AdaptiveViewportState) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.device = state.deviceTier;
  root.dataset.orientation = state.isLandscape ? 'landscape' : 'portrait';
  root.dataset.touch = state.isTouch ? 'true' : 'false';

  const pxMap: Record<DeviceTier, string> = {
    'compact-phone': '12px',
    phone: '16px',
    tablet: '24px',
    laptop: '32px',
    'desktop-wide': '40px',
  };

  const maxMap: Record<DeviceTier, string> = {
    'compact-phone': '100%',
    phone: '100%',
    tablet: '1024px',
    laptop: '1280px',
    'desktop-wide': '1440px',
  };

  root.style.setProperty('--aegea-vw', `${state.width}px`);
  root.style.setProperty('--aegea-vh', `${state.height}px`);
  root.style.setProperty('--aegea-container-px', pxMap[state.deviceTier]);
  root.style.setProperty('--aegea-container-max', maxMap[state.deviceTier]);
}

export function useAdaptiveViewport(): AdaptiveViewportState {
  const [viewport, setViewport] = useState<AdaptiveViewportState>(() => {
    const initial = measureViewport();
    syncRootViewportVariables(initial);
    return initial;
  });

  useEffect(() => {
    let rafId = 0;

    const update = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const next = measureViewport();
        syncRootViewportVariables(next);
        setViewport((prev) =>
          prev.width === next.width &&
          prev.height === next.height &&
          prev.deviceTier === next.deviceTier &&
          prev.isLandscape === next.isLandscape
            ? prev
            : next
        );
      });
    };

    update();
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('orientationchange', update, { passive: true });
    window.visualViewport?.addEventListener('resize', update, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, []);

  return viewport;
}
