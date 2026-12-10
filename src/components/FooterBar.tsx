import { memo } from 'react';
import type { Breakpoint } from '../hooks/useViewport';

interface FooterBarProps {
  breakpoint: Breakpoint;
}

/**
 * Persistent aerospace-grade bottom attribution & instrumentation status bar
 * for Desktop (24px) and Tablet (26px). Mobile integrates attribution inside SideRail.
 */
export const FooterBar = memo(function FooterBar({ breakpoint }: FooterBarProps) {
  if (breakpoint === 'mobile') {
    return null;
  }

  const isDesktop = breakpoint === 'desktop';

  return (
    <footer
      aria-label="Observatory attribution and telemetry status"
      className="w-full shrink-0 border-t px-3 flex items-center justify-between gap-3 whitespace-nowrap overflow-hidden"
      style={{
        height: isDesktop ? 'var(--footer-desktop)' : 'var(--footer-tablet)',
        backgroundColor: 'var(--bg-surface-1)',
        borderColor: 'var(--border-hairline)',
      }}
    >
      {/* Left: System Identity */}
      <div className="flex items-center gap-2 min-w-0">
        <span
          className="inline-block w-1 h-1 shrink-0"
          style={{ backgroundColor: 'var(--accent-signal)' }}
          aria-hidden="true"
        />
        <span
          className="mono-data text-[10px] tracking-wider"
          style={{ color: 'var(--text-secondary)' }}
        >
          MERIDIAN
        </span>
        <span
          className="mono-data text-[10px] tracking-wider"
          style={{ color: 'var(--text-muted)' }}
        >
          {isDesktop ? '// GLOBAL SUBSEA FIBER OBSERVATORY' : '// WGS84'}
        </span>
      </div>

      {/* Center (Desktop) / Right (Tablet): Author Attribution */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span
          className="text-[11px] tracking-[0.01em]"
          style={{ color: 'var(--text-secondary)' }}
        >
          Made by
        </span>
        <span
          className="text-[11px] font-medium tracking-[-0.01em]"
          style={{ color: 'var(--text-primary)' }}
        >
          Aditya Misra
        </span>
      </div>

      {/* Right (Desktop only): Technical Reference Frame */}
      {isDesktop && (
        <div className="flex items-center gap-2 shrink-0">
          <span
            className="w-px h-2.5 shrink-0"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />
          <span
            className="mono-data text-[10px] tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            WGS84 · ITU-T G.654.E
          </span>
        </div>
      )}
    </footer>
  );
});
