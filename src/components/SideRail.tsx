import { Activity, AlertTriangle, Globe, Grid2X2, HelpCircle, List } from 'lucide-react';
import type { AppView } from '../data/types';
import type { Breakpoint } from '../hooks/useViewport';

interface SideRailProps {
  activeView: AppView;
  onViewChange: (view: AppView) => void;
  directoryOpen: boolean;
  onToggleDirectory: () => void;
  onOpenShortcuts: () => void;
  breakpoint: Breakpoint;
}

const NAV_ITEMS: Array<{
  id: AppView;
  label: string;
  shortLabel: string;
  shortcut: string;
  Icon: typeof Globe;
}> = [
  { id: 'atlas', label: 'Subsea Vector Atlas', shortLabel: 'Atlas', shortcut: '1', Icon: Globe },
  {
    id: 'simulator',
    label: 'Optical Path Simulator',
    shortLabel: 'Sim',
    shortcut: '2',
    Icon: Activity,
  },
  {
    id: 'matrix',
    label: 'Global Latency Matrix',
    shortLabel: 'Matrix',
    shortcut: '4',
    Icon: Grid2X2,
  },
  {
    id: 'ledger',
    label: 'Fault & Outage Ledger',
    shortLabel: 'Ledger',
    shortcut: '3',
    Icon: AlertTriangle,
  },
];

export function SideRail({
  activeView,
  onViewChange,
  directoryOpen,
  onToggleDirectory,
  onOpenShortcuts,
  breakpoint,
}: SideRailProps) {
  // Tablet puts primary navigation in the unified 52px top bar
  if (breakpoint === 'tablet') {
    return null;
  }

  // Mobile: Thumb-zone fixed bottom navigation dock + integrated 22px attribution rail
  if (breakpoint === 'mobile') {
    return (
      <div
        className="relative z-40 w-full shrink-0 border-t flex flex-col"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <nav
          aria-label="Primary mobile navigation"
          className="w-full grid grid-cols-4"
        >
          {NAV_ITEMS.map(({ id, shortLabel, Icon }) => {
            const active = activeView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onViewChange(id)}
                aria-current={active ? 'page' : undefined}
                className="relative flex flex-col items-center justify-center gap-1 min-h-[56px]"
                style={{
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                {active && (
                  <span
                    className="absolute top-0 left-4 right-4 h-[2px]"
                    style={{ backgroundColor: 'var(--accent-signal)' }}
                    aria-hidden="true"
                  />
                )}
                <Icon size={18} strokeWidth={1.75} />
                <span className="mono-data text-[10px] tracking-wider uppercase">
                  {shortLabel}
                </span>
              </button>
            );
          })}
        </nav>

        <div
          role="contentinfo"
          aria-label="Attribution"
          className="w-full border-t flex items-center justify-center gap-1.5 whitespace-nowrap"
          style={{
            height: 'var(--footer-mobile-strip)',
            borderColor: 'var(--border-hairline)',
            backgroundColor: 'var(--bg-surface-1)',
          }}
        >
          <span
            className="inline-block w-1 h-1 shrink-0"
            style={{ backgroundColor: 'var(--accent-signal)' }}
            aria-hidden="true"
          />
          <span
            className="text-[10px] tracking-[0.01em]"
            style={{ color: 'var(--text-secondary)' }}
          >
            Made by
          </span>
          <span
            className="text-[10px] font-medium tracking-[-0.01em]"
            style={{ color: 'var(--text-primary)' }}
          >
            Aditya Misra
          </span>
        </div>
      </div>
    );
  }

  // Desktop: Persistent 56px left icon rail
  return (
    <nav
      aria-label="Primary navigation"
      className="w-[56px] shrink-0 h-full border-r flex flex-col items-center justify-between py-2"
      style={{
        backgroundColor: 'var(--bg-surface-1)',
        borderColor: 'var(--border-hairline)',
      }}
    >
      <div className="flex flex-col items-center gap-1.5 w-full">
        {NAV_ITEMS.map(({ id, label, shortcut, Icon }) => {
          const active = activeView === id;
          return (
            <div key={id} className="relative group w-full flex justify-center">
              {active && (
                <span
                  className="absolute left-0 top-1.5 bottom-1.5 w-[2px]"
                  style={{ backgroundColor: 'var(--accent-signal)' }}
                  aria-hidden="true"
                />
              )}
              <button
                type="button"
                onClick={() => onViewChange(id)}
                aria-label={`${label} (Shortcut ${shortcut})`}
                aria-current={active ? 'page' : undefined}
                className="w-10 h-10 flex items-center justify-center border transition-colors"
                style={{
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: active ? 'var(--bg-surface-2)' : 'transparent',
                  borderColor: active ? 'var(--border-strong)' : 'transparent',
                  color: active ? 'var(--accent-signal)' : 'var(--text-secondary)',
                }}
              >
                <Icon size={18} strokeWidth={1.6} />
              </button>

              {/* Precision side tooltip */}
              <div
                className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute left-[54px] top-1/2 -translate-y-1/2 z-30 whitespace-nowrap px-2.5 py-1.5 border flex items-center gap-2"
                style={{
                  backgroundColor: 'var(--bg-surface-2)',
                  borderColor: 'var(--border-strong)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <span className="text-[12px]" style={{ color: 'var(--text-primary)' }}>
                  {label}
                </span>
                <kbd
                  className="mono-data text-[10px] px-1 border"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-muted)',
                    borderRadius: 'var(--radius-xs)',
                  }}
                >
                  {shortcut}
                </kbd>
              </div>
            </div>
          );
        })}

        <span
          className="w-6 h-px my-1"
          style={{ backgroundColor: 'var(--border-hairline)' }}
          aria-hidden="true"
        />

        {/* System Directory Index Toggle */}
        <div className="relative group w-full flex justify-center">
          <button
            type="button"
            onClick={onToggleDirectory}
            aria-label="System Directory Index (Shortcut I)"
            aria-pressed={directoryOpen}
            className="w-10 h-10 flex items-center justify-center border transition-colors"
            style={{
              borderRadius: 'var(--radius-xs)',
              backgroundColor: directoryOpen ? 'var(--accent-signal-dim)' : 'transparent',
              borderColor: directoryOpen ? 'var(--accent-signal)' : 'transparent',
              color: directoryOpen ? 'var(--accent-signal)' : 'var(--text-secondary)',
            }}
          >
            <List size={18} strokeWidth={1.6} />
          </button>
          <div
            className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute left-[54px] top-1/2 -translate-y-1/2 z-30 whitespace-nowrap px-2.5 py-1.5 border flex items-center gap-2"
            style={{
              backgroundColor: 'var(--bg-surface-2)',
              borderColor: 'var(--border-strong)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <span className="text-[12px]" style={{ color: 'var(--text-primary)' }}>
              System Directory
            </span>
            <kbd
              className="mono-data text-[10px] px-1 border"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-muted)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              I
            </kbd>
          </div>
        </div>
      </div>

      {/* Bottom Keyboard Shortcuts Hint */}
      <div className="relative group w-full flex justify-center">
        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label="Keyboard shortcuts (?)"
          className="w-10 h-10 flex items-center justify-center border transition-colors"
          style={{
            borderRadius: 'var(--radius-xs)',
            borderColor: 'transparent',
            color: 'var(--text-muted)',
          }}
        >
          <HelpCircle size={17} strokeWidth={1.6} />
        </button>
        <div
          className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute left-[54px] top-1/2 -translate-y-1/2 z-30 whitespace-nowrap px-2.5 py-1.5 border flex items-center gap-2"
          style={{
            backgroundColor: 'var(--bg-surface-2)',
            borderColor: 'var(--border-strong)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <span className="text-[12px]" style={{ color: 'var(--text-primary)' }}>
            Keyboard Shortcuts
          </span>
          <kbd
            className="mono-data text-[10px] px-1 border"
            style={{
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-muted)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            ?
          </kbd>
        </div>
      </div>
    </nav>
  );
}
