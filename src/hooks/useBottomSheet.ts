import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export type SheetDetent = 'peek' | 'split' | 'expanded';

// Visible heights as a fraction of dynamic viewport height (dvh)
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

  // Reset to initial detent whenever sheet opens fresh
  useEffect(() => {
    if (isOpen) {
      setDetent(initialDetent);
      setDragOffsetY(0);
      setIsDragging(false);
    }
  }, [isOpen, initialDetent]);

  const sheetHeightPx = Math.round(viewportHeight * DETENT_HEIGHT_RATIO.expanded);

  const detentToTranslateY = useCallback(
    (d: SheetDetent): number => {
      const visiblePx = Math.round(viewportHeight * DETENT_HEIGHT_RATIO[d]);
      return Math.max(0, sheetHeightPx - visiblePx);
    },
    [viewportHeight, sheetHeightPx]
  );

  const baseTranslateY = isOpen ? detentToTranslateY(detent) : sheetHeightPx + 40;
  const translateY = Math.max(0, baseTranslateY + dragOffsetY);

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
      const delta = e.clientY - startYRef.current;
      setDragOffsetY(delta);
    },
    [isDragging]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDragging) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      const deltaY = lastYRef.current - startYRef.current;
      const elapsedMs = Math.max(performance.now() - startTimeRef.current, 16);
      const velocityPxPerMs = deltaY / elapsedMs;

      setIsDragging(false);
      setDragOffsetY(0);

      // Fast flick gesture
      if (velocityPxPerMs > 0.55) {
        if (detent === 'expanded') {
          setDetent('split');
        } else if (detent === 'split') {
          setDetent('peek');
        } else {
          onDismiss();
        }
        return;
      }

      if (velocityPxPerMs < -0.55) {
        if (detent === 'peek') {
          setDetent('split');
        } else {
          setDetent('expanded');
        }
        return;
      }

      // Snap to nearest detent by resting position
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
    [isDragging, detent, baseTranslateY, detentToTranslateY, viewportHeight, onDismiss]
  );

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
    cycleDetent,
  };
}
