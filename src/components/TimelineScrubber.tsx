import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, X } from 'lucide-react';
import { computeTimelineStats } from '../engine/opticalPhysics';

interface TimelineScrubberProps {
  selectedYear: number;
  onChangeYear: (year: number) => void;
  onClose: () => void;
  rightInsetPx: number;
  isMobile: boolean;
  prefersReducedMotion: boolean;
}

export const TIMELINE_MIN_YEAR = 2016;
export const TIMELINE_MAX_YEAR = 2025;

export function TimelineScrubber({
  selectedYear,
  onChangeYear,
  onClose,
  rightInsetPx,
  isMobile,
  prefersReducedMotion,
}: TimelineScrubberProps) {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing || prefersReducedMotion) return;
    const id = window.setInterval(() => {
      onChangeYear(
        selectedYear >= TIMELINE_MAX_YEAR ? TIMELINE_MIN_YEAR : selectedYear + 1
      );
    }, 950);
    return () => window.clearInterval(id);
  }, [playing, prefersReducedMotion, selectedYear, onChangeYear]);

  const stats = useMemo(() => computeTimelineStats(selectedYear), [selectedYear]);

  return (
    <div
      role="region"
      aria-label="Subsea backbone commissioning history timeline"
      className="absolute left-3 right-3 z-20 flex justify-center pointer-events-none"
      style={{
        bottom: isMobile ? '64px' : '54px',
        paddingRight: rightInsetPx > 0 ? `${rightInsetPx}px` : undefined,
        transition: 'padding-right var(--dur-std) var(--ease-decel)',
      }}
    >
      <div
        className="pointer-events-auto w-full max-w-[660px] border px-3 py-2 flex flex-col gap-2"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-strong)',
          borderRadius: 'var(--radius-xs)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {!prefersReducedMotion && (
              <button
                type="button"
                onClick={() => setPlaying((prev) => !prev)}
                aria-label={playing ? 'Pause history playback' : 'Play history timeline'}
                className="w-7 h-7 flex items-center justify-center border shrink-0"
                style={{
                  borderColor: playing ? 'var(--accent-signal-border)' : 'var(--border-strong)',
                  backgroundColor: playing ? 'var(--accent-signal-dim)' : 'var(--bg-surface-2)',
                  color: 'var(--accent-signal)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {playing ? <Pause size={12} /> : <Play size={12} />}
              </button>
            )}
            <span className="micro-label shrink-0">RFS HISTORY</span>
            <span
              className="mono-data text-[15px] font-semibold"
              style={{ color: 'var(--accent-signal)' }}
            >
              {selectedYear}
            </span>
          </div>

          <div className="flex items-center gap-3 mono-data text-[11px] min-w-0">
            <span style={{ color: 'var(--text-primary)' }}>
              {stats.commissionedCount}/{stats.totalCount}
              {!isMobile && (
                <span style={{ color: 'var(--text-muted)' }}> SYSTEMS</span>
              )}
            </span>
            <span style={{ color: 'var(--text-primary)' }}>
              {stats.cumulativeCapacityTbps.toLocaleString()}{' '}
              <span style={{ color: 'var(--text-muted)' }}>Tbps</span>
            </span>
            {!isMobile && (
              <span style={{ color: 'var(--text-secondary)' }}>
                {stats.cumulativeLengthKm.toLocaleString()}{' '}
                <span style={{ color: 'var(--text-muted)' }}>km</span>
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close RFS history scrubber"
              className="w-7 h-7 flex items-center justify-center border shrink-0"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-surface-2)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {TIMELINE_MIN_YEAR}
          </span>
          <input
            type="range"
            min={TIMELINE_MIN_YEAR}
            max={TIMELINE_MAX_YEAR}
            step={1}
            value={selectedYear}
            onChange={(e) => {
              setPlaying(false);
              onChangeYear(Number(e.target.value));
            }}
            aria-label="Filter subsea cables by Ready-for-Service year"
            className="flex-1 accent-[#FF5500] cursor-pointer"
          />
          <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {TIMELINE_MAX_YEAR}
          </span>
        </div>
      </div>
    </div>
  );
}
