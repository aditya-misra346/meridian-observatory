import { memo, useEffect, useState } from 'react';
import { AlertTriangle, List, Search } from 'lucide-react';
import { SUBSEA_CABLES } from '../data/cables';
import { FAULT_EVENTS } from '../data/faults';
import type { AppView } from '../data/types';
import type { Breakpoint } from '../hooks/useViewport';

interface TopTelemetryBarProps {
  activeView: AppView;
  onViewChange: (view: AppView) => void;
  directoryOpen: boolean;
  onToggleDirectory: () => void;
  onOpenCommand: () => void;
  breakpoint: Breakpoint;
}

const LIT_CAPACITY_TBPS = SUBSEA_CABLES.filter((c) => c.status !== 'PLANNED').reduce(
  (sum, c) => sum + c.designCapacityTbps,
  0
);
const TOTAL_CAPACITY_TBPS = SUBSEA_CABLES.reduce(
  (sum, c) => sum + c.designCapacityTbps,
  0
);
const ACTIVE_CABLE_COUNT = SUBSEA_CABLES.filter((c) => c.status === 'ACTIVE').length;
const TOTAL_CABLE_COUNT = SUBSEA_CABLES.length;
const ACTIVE_FAULT_COUNT = FAULT_EVENTS.filter((f) => f.status !== 'REPAIRED').length;

function formatUtcTime(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss} UTC`;
}

// Isolated 1Hz clock so the parent shell never re-renders on clock ticks
const UtcClock = memo(function UtcClock() {
  const [clock, setClock] = useState<string>(() => formatUtcTime(new Date()));

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(formatUtcTime(new Date()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <span className="mono-data text-[12px]" style={{ color: 'var(--text-primary)' }}>
      {clock}
    </span>
  );
});

export function TopTelemetryBar({
  activeView,
  onViewChange,
  directoryOpen,
  onToggleDirectory,
  onOpenCommand,
  breakpoint,
}: TopTelemetryBarProps) {
  const isDesktop = breakpoint === 'desktop';
  const isTablet = breakpoint === 'tablet';
  const isMobile = breakpoint === 'mobile';

  const heightPx = isDesktop ? 44 : isTablet ? 52 : 48;

  return (
    <header
      className="w-full shrink-0 flex items-center justify-between px-3 border-b gap-2"
      style={{
        height: `${heightPx}px`,
        backgroundColor: 'var(--bg-surface-1)',
        borderColor: 'var(--border-hairline)',
      }}
    >
      {/* Left: Brand Wordmark */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        <button
          type="button"
          onClick={() => onViewChange('atlas')}
          className="flex items-center gap-2 text-left"
          aria-label="MERIDIAN Subsea Atlas home"
        >
          <span
            className="inline-block w-2 h-2 shrink-0"
            style={{ backgroundColor: 'var(--accent-signal)' }}
            aria-hidden="true"
          />
          <span
            className="font-semibold tracking-[-0.03em] text-[14px]"
            style={{ color: 'var(--text-primary)' }}
          >
            MERIDIAN
          </span>
          {!isMobile && (
            <span className="mono-data text-[11px] whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
              // SUBSEA ATLAS
            </span>
          )}
        </button>

        {/* Tablet Condensed Navigation Tabs */}
        {isTablet && (
          <nav
            aria-label="Primary views"
            className="ml-3 flex items-center gap-1"
          >
            {(
              [
                { id: 'atlas', label: 'ATLAS' },
                { id: 'simulator', label: 'SIMULATOR' },
                { id: 'matrix', label: 'MATRIX' },
                { id: 'ledger', label: 'LEDGER' },
              ] as const
            ).map((tab) => {
              const active = activeView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onViewChange(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className="mono-data text-[11px] px-3 min-h-[44px] flex items-center tracking-wider border-b-2 transition-colors"
                  style={{
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    borderBottomColor: active ? 'var(--accent-signal)' : 'transparent',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Center: Desktop Telemetry Readouts (Zero clipping at 1280px laptop width) */}
      {isDesktop && (
        <div
          className="flex items-center gap-3.5 h-full min-w-0 overflow-hidden"
          aria-label="Global subsea network telemetry"
        >
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="micro-label">TIME</span>
            <UtcClock />
          </div>
          <span
            className="w-px h-4 shrink-0"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />
          <div
            className="flex items-center gap-1.5 whitespace-nowrap"
            title={`Lit Operational Capacity: ${LIT_CAPACITY_TBPS.toLocaleString()} Tbps | Total Indexed (incl. Pre-RFS): ${TOTAL_CAPACITY_TBPS.toLocaleString()} Tbps`}
          >
            <span className="micro-label">LIT CAP</span>
            <span className="mono-data text-[12px]" style={{ color: 'var(--text-primary)' }}>
              {LIT_CAPACITY_TBPS.toLocaleString()}
              <span style={{ color: 'var(--text-muted)' }}>
                /{TOTAL_CAPACITY_TBPS.toLocaleString()} Tbps
              </span>
            </span>
          </div>
          <span
            className="w-px h-4 shrink-0"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="micro-label">SYSTEMS</span>
            <span className="mono-data text-[12px]" style={{ color: 'var(--text-primary)' }}>
              {ACTIVE_CABLE_COUNT}/{TOTAL_CABLE_COUNT} ACTIVE
            </span>
          </div>
          <span
            className="w-px h-4 shrink-0"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => onViewChange('ledger')}
            className="flex items-center gap-1.5 px-2 py-1 border transition-colors whitespace-nowrap shrink-0"
            style={{
              borderColor: 'rgba(239, 68, 68, 0.35)',
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              borderRadius: 'var(--radius-xs)',
            }}
            aria-label={`${ACTIVE_FAULT_COUNT} active subsea cable fault alerts. Open Fault Ledger.`}
          >
            <span
              className="inline-block w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: 'var(--status-fault)' }}
            />
            <span className="mono-data text-[11px]" style={{ color: 'var(--status-fault)' }}>
              {ACTIVE_FAULT_COUNT} FAULTS
            </span>
          </button>
        </div>
      )}

      {/* Right: Mobile UTC/Alerts + Global Command Bar Trigger */}
      <div className="flex items-center gap-2 shrink-0">
        {isMobile && <UtcClock />}

        {(isTablet || isMobile) && (
          <>
            <button
              type="button"
              onClick={onToggleDirectory}
              aria-pressed={directoryOpen}
              className="flex items-center justify-center gap-1 px-2 border"
              style={{
                minWidth: '44px',
                minHeight: isTablet ? '44px' : '36px',
                borderColor: directoryOpen ? 'var(--accent-signal)' : 'var(--border-hairline)',
                backgroundColor: directoryOpen ? 'var(--accent-signal-dim)' : 'var(--bg-surface-2)',
                color: directoryOpen ? 'var(--accent-signal)' : 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
              aria-label="Toggle System Directory index"
            >
              <List size={14} strokeWidth={1.75} />
              {isTablet && <span className="mono-data text-[10px]">INDEX</span>}
            </button>
            <button
              type="button"
              onClick={() => onViewChange('ledger')}
              className="flex items-center justify-center gap-1 px-2 border"
              style={{
                minWidth: '44px',
                minHeight: isTablet ? '44px' : '36px',
                borderColor: 'rgba(239, 68, 68, 0.35)',
                backgroundColor: 'rgba(239, 68, 68, 0.08)',
                color: 'var(--status-fault)',
                borderRadius: 'var(--radius-xs)',
              }}
              aria-label={`${ACTIVE_FAULT_COUNT} active faults`}
            >
              <AlertTriangle size={13} strokeWidth={1.75} />
              <span className="mono-data text-[11px]">{ACTIVE_FAULT_COUNT}</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onOpenCommand}
          className={`flex items-center ${isMobile ? 'justify-center' : 'justify-between gap-2.5 px-2.5'} border transition-colors`}
          style={{
            height: isDesktop ? '28px' : isTablet ? '44px' : '36px',
            minWidth: isMobile ? '44px' : isTablet ? '148px' : '196px',
            backgroundColor: 'var(--bg-surface-2)',
            borderColor: 'var(--border-hairline)',
            borderRadius: 'var(--radius-xs)',
            color: 'var(--text-secondary)',
          }}
          aria-label="Open global command search (Command K)"
        >
          <span className="flex items-center gap-2">
            <Search size={13} strokeWidth={1.75} />
            {!isMobile && <span className="text-[12px]">Search cables, hubs...</span>}
          </span>
          {isDesktop && (
            <kbd
              className="mono-data text-[10px] px-1.5 py-0.5 border"
              style={{
                backgroundColor: 'var(--bg-surface-1)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-muted)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              ⌘K
            </kbd>
          )}
        </button>
      </div>
    </header>
  );
}
