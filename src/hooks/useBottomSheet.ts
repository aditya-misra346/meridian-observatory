import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export type SheetDetent = 'peek' | 'split' | 'expanded';

const DETENT_HEIGHT_RATIO: Record<SheetDetent, number> = {
  peek: 0.22,
  split: 0.56,
  expanded: 0.92,
};

interface UseBottomSheetOptions {
  isOpen: boolean;
  viewportHeight: number;
  initialDetent?: SheetDetent;
  onDismiss: () => void;
}

export interface UseBottomSheetResult {
  detent: SheetDetent;
  setDetent: (next: SheetDetent) => void;
  translateY: number;
  sheetHeightPx: number;
  isDragging: boolean;
  handlePointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  handleBodyTouchStart: (e: React.TouchEvent<HTMLDivElement>) => void;
  handleBodyTouchMove: (e: React.TouchEvent<HTMLDivElement>) => void;
  handleBodyTouchEnd: () => void;
  cycleDetent: () => void;
}

export function useBottomSheet({
  isOpen,
  viewportHeight,
  initialDetent = 'split',
  onDismiss,
}: UseBottomSheetOptions): UseBottomSheetResult {
  const [detent, setDetent] = useState<SheetDetent>(initialDetent);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const startYRef = useRef(0);
  const startTimeRef = useRef(0);
  const lastYRef = useRef(0);
  const bodyPullActiveRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setDetent(initialDetent);
      setDragOffsetY(0);
      setIsDragging(false);
      bodyPullActiveRef.current = false;
    }
  }, [isOpen, initialDetent]);

  // Reserve mobile top bar (48px) and mobile bottom dock + attribution rail (78px)
  const usableHeight = Math.max(240, viewportHeight - 48 - 78);
  const sheetHeightPx = Math.min(
    Math.round(viewportHeight * DETENT_HEIGHT_RATIO.expanded),
    usableHeight
  );

  const detentToTranslateY = useCallback(
    (d: SheetDetent): number => {
      const visiblePx = Math.min(
        Math.round(viewportHeight * DETENT_HEIGHT_RATIO[d]),
        sheetHeightPx
      );
      return Math.max(0, sheetHeightPx - visiblePx);
    },
    [viewportHeight, sheetHeightPx]
  );

  const baseTranslateY = isOpen ? detentToTranslateY(detent) : sheetHeightPx + 40;
  const translateY = Math.max(0, baseTranslateY + dragOffsetY);

  const finalizeDrag = useCallback(
    (deltaY: number, elapsedMs: number) => {
      const velocityPxPerMs = deltaY / Math.max(elapsedMs, 16);
      setIsDragging(false);
      setDragOffsetY(0);

      if (velocityPxPerMs > 0.55) {
        if (detent === 'expanded') setDetent('split');
        else if (detent === 'split') setDetent('peek');
        else onDismiss();
        return;
      }

      if (velocityPxPerMs < -0.55) {
        if (detent === 'peek') setDetent('split');
        else setDetent('expanded');
        return;
      }

      const restingY = baseTranslateY + deltaY;
      const dismissThreshold = detentToTranslateY('peek') + viewportHeight * 0.12;
      if (restingY > dismissThreshold) {
        onDismiss();
        return;
      }

      const candidates: SheetDetent[] = ['expanded', 'split', 'peek'];
      let closest: SheetDetent = detent;
      let minDiff = Infinity;
      for (const c of candidates) {
        const diff = Math.abs(detentToTranslateY(c) - restingY);
        if (diff < minDiff) {
          minDiff = diff;
          closest = c;
        }
      }
      setDetent(closest);
    },
    [detent, baseTranslateY, detentToTranslateY, viewportHeight, onDismiss]
  );

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select')) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    startYRef.current = e.clientY;
    lastYRef.current = e.clientY;
    startTimeRef.current = performance.now();
    setIsDragging(true);
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDragging) return;
      lastYRef.current = e.clientY;
      setDragOffsetY(e.clientY - startYRef.current);
    },
    [isDragging]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDragging) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      finalizeDrag(
        lastYRef.current - startYRef.current,
        performance.now() - startTimeRef.current
      );
    },
    [isDragging, finalizeDrag]
  );

  // Scroll-to-drag handoff when pulling downward at scrollTop === 0
  const handleBodyTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const t0 = e.touches[0];
    if (!t0) return;
    startYRef.current = t0.clientY;
    lastYRef.current = t0.clientY;
    startTimeRef.current = performance.now();
    bodyPullActiveRef.current = false;
  }, []);

  const handleBodyTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const t0 = e.touches[0];
    if (!t0) return;
    const deltaY = t0.clientY - startYRef.current;
    const atTop = e.currentTarget.scrollTop <= 0;

    if (!bodyPullActiveRef.current && atTop && deltaY > 10) {
      bodyPullActiveRef.current = true;
      setIsDragging(true);
    }

    if (bodyPullActiveRef.current) {
      lastYRef.current = t0.clientY;
      setDragOffsetY(Math.max(0, deltaY));
    }
  }, []);

  const handleBodyTouchEnd = useCallback(() => {
    if (!bodyPullActiveRef.current) return;
    bodyPullActiveRef.current = false;
    finalizeDrag(
      Math.max(0, lastYRef.current - startYRef.current),
      performance.now() - startTimeRef.current
    );
  }, [finalizeDrag]);

  const cycleDetent = useCallback(() => {
    setDetent((prev) => {
      if (prev === 'peek') return 'split';
      if (prev === 'split') return 'expanded';
      return 'peek';
    });
  }, []);

  return {
    detent,
    setDetent,
    translateY,
    sheetHeightPx,
    isDragging,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleBodyTouchStart,
    handleBodyTouchMove,
    handleBodyTouchEnd,
    cycleDetent,
  };
}
