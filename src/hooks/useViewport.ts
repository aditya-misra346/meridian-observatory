import { useEffect, useState } from 'react';

export type Breakpoint = 'mobile' | 'tablet' | 'desktop';

export interface ViewportState {
  width: number;
  height: number;
  breakpoint: Breakpoint;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  prefersReducedMotion: boolean;
}

function getBreakpoint(width: number): Breakpoint {
  if (width < 768) return 'mobile';
  if (width < 1280) return 'tablet';
  return 'desktop';
}

function readViewport(): ViewportState {
  if (typeof window === 'undefined') {
    return {
      width: 1440,
      height: 900,
      breakpoint: 'desktop',
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      prefersReducedMotion: false,
    };
  }

  const width = window.innerWidth;
  const height = window.visualViewport?.height ?? window.innerHeight;
  const breakpoint = getBreakpoint(width);
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return {
    width,
    height,
    breakpoint,
    isMobile: breakpoint === 'mobile',
    isTablet: breakpoint === 'tablet',
    isDesktop: breakpoint === 'desktop',
    prefersReducedMotion,
  };
}

export function useViewport(): ViewportState {
  const [state, setState] = useState<ViewportState>(readViewport);

  useEffect(() => {
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    let rafId = 0;

    const handleUpdate = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        setState(readViewport());
      });
    };

    window.addEventListener('resize', handleUpdate, { passive: true });
    window.visualViewport?.addEventListener('resize', handleUpdate, { passive: true });
    mql.addEventListener('change', handleUpdate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleUpdate);
      window.visualViewport?.removeEventListener('resize', handleUpdate);
      mql.removeEventListener('change', handleUpdate);
    };
  }, []);

  return state;
}
