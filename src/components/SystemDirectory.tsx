import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { SUBSEA_CABLES } from '../data/cables';
import type { CableStatus, OwnerFilter } from '../data/types';
import { matchesOwnerFilter } from '../engine/opticalPhysics';
import type { Breakpoint } from '../hooks/useViewport';

interface SystemDirectoryProps {
  isOpen: boolean;
  selectedCableId: string | null;
  ownerFilter: OwnerFilter;
  onOwnerFilterChange: (filter: OwnerFilter) => void;
  onHoverCable: (cableId: string | null) => void;
  onSelectCable: (cableId: string) => void;
  onClose: () => void;
  breakpoint: Breakpoint;
}

type SortKey = 'designCapacityTbps' | 'lengthKm' | 'rfsYear' | 'status';

const STATUS_DOT: Record<CableStatus, string> = {
  ACTIVE: 'var(--status-active)',
  DEGRADED: 'var(--status-degraded)',
  FAULT: 'var(--status-fault)',
  PLANNED: 'var(--status-planned)',
};

const MAX_CAPACITY_TBPS = Math.max(...SUBSEA_CABLES.map((c) => c.designCapacityTbps));
const TOTAL_GLOBAL_TBPS = SUBSEA_CABLES.reduce((sum, c) => sum + c.designCapacityTbps, 0);

const OWNER_OPTIONS: Array<{ key: OwnerFilter; label: string }> = [
  { key: 'ALL', label: 'ALL' },
  { key: 'GOOGLE', label: 'GOOGLE' },
  { key: 'META', label: 'META' },
  { key: 'MICROSOFT', label: 'MSFT' },
  { key: 'AMAZON', label: 'AWS' },
  { key: 'CONSORTIA', label: 'TELCO' },
];

export function SystemDirectory({
  isOpen,
  selectedCableId,
  ownerFilter,
  onOwnerFilterChange,
  onHoverCable,
  onSelectCable,
  onClose,
  breakpoint,
}: SystemDirectoryProps) {
  const [sortKey, setSortKey] = useState<SortKey>('designCapacityTbps');
  const [sortAsc, setSortAsc] = useState(false);

  const isMobile = breakpoint === 'mobile';
  const isTablet = breakpoint === 'tablet';

  const sortedCables = useMemo(() => {
    return SUBSEA_CABLES.filter((c) => matchesOwnerFilter(c, ownerFilter)).sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'status') {
        cmp = a.status.localeCompare(b.status);
      } else {
        cmp = a[sortKey] - b[sortKey];
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [ownerFilter, sortKey, sortAsc]);

  const filteredTbps = useMemo(
    () => sortedCables.reduce((sum, c) => sum + c.designCapacityTbps, 0),
    [sortedCables]
  );
  const filteredSharePct = Math.round((filteredTbps / Math.max(TOTAL_GLOBAL_TBPS, 1)) * 100);

  if (!isOpen) return null;

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((p) => !p);
    else {
      setSortKey(key);
      setSortAsc(key === 'status');
    }
  };

  return (
    <aside
      aria-label="Subsea System Directory Index"
      className="h-full shrink-0 border-r flex flex-col overflow-hidden z-20"
      style={{
        width: isMobile ? '100%' : isTablet ? '320px' : '340px',
        position: isMobile ? 'absolute' : 'relative',
        inset: isMobile ? 0 : undefined,
        backgroundColor: 'var(--bg-surface-1)',
        borderColor: 'var(--border-hairline)',
      }}
      onMouseLeave={() => onHoverCable(null)}
    >
      {/* Header */}
      <div
        className="shrink-0 px-3.5 py-3 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div>
          <div className="micro-label">INDEXED BACKBONE ({SUBSEA_CABLES.length})</div>
          <h2 className="heading-lg mt-0.5">System Directory</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close system directory"
          className="flex items-center justify-center border"
          style={{
            width: isMobile || isTablet ? '44px' : '30px',
            height: isMobile || isTablet ? '44px' : '30px',
            borderColor: 'var(--border-hairline)',
            backgroundColor: 'var(--bg-surface-2)',
            color: 'var(--text-secondary)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <X size={14} />
        </button>
      </div>

      {/* Ownership / Hyperscaler Filter Strip */}
      <div
        className="shrink-0 px-3 py-2 border-b flex flex-col gap-1.5"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="micro-label">OWNERSHIP</span>
          <span className="mono-data text-[10px]" style={{ color: 'var(--text-secondary)' }}>
            {sortedCables.length} SYS · {filteredTbps.toLocaleString()} Tbps ({filteredSharePct}%)
          </span>
        </div>
        <div className="grid grid-cols-6 gap-1">
          {OWNER_OPTIONS.map((opt) => {
            const active = ownerFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onOwnerFilterChange(opt.key)}
                aria-pressed={active}
                className="mono-data text-[9px] py-1 border text-center"
                style={{
                  minHeight: isTablet ? '36px' : '24px',
                  borderRadius: 'var(--radius-xs)',
                  borderColor: active
                    ? 'var(--accent-signal-border)'
                    : 'var(--border-hairline)',
                  backgroundColor: active ? 'var(--accent-signal-dim)' : 'var(--bg-canvas)',
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sort Bar */}
      <div
        className="shrink-0 px-3 py-2 border-b grid grid-cols-4 gap-1"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        {(
          [
            { key: 'designCapacityTbps', label: 'TBPS' },
            { key: 'lengthKm', label: 'KM' },
            { key: 'rfsYear', label: 'RFS' },
            { key: 'status', label: 'STATUS' },
          ] as const
        ).map((col) => {
          const active = sortKey === col.key;
          return (
            <button
              key={col.key}
              type="button"
              onClick={() => toggleSort(col.key)}
              aria-pressed={active}
              className="mono-data text-[10px] py-1 px-1.5 border inline-flex items-center justify-center gap-1"
              style={{
                minHeight: isMobile || isTablet ? '34px' : '26px',
                borderRadius: 'var(--radius-xs)',
                borderColor: active ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                backgroundColor: active ? 'var(--accent-signal-dim)' : 'var(--bg-surface-1)',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <span>{col.label}</span>
              {active && (sortAsc ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}
            </button>
          );
        })}
      </div>

      {/* Cable List with Inline Capacity Micro-Bars */}
      <div
        className="flex-1 overflow-y-auto meridian-scroll divide-y"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        {sortedCables.map((cable) => {
          const selected = cable.id === selectedCableId;
          const capPct = Math.max(4, Math.round((cable.designCapacityTbps / MAX_CAPACITY_TBPS) * 100));
          return (
            <button
              key={cable.id}
              type="button"
              onMouseEnter={() => onHoverCable(cable.id)}
              onFocus={() => onHoverCable(cable.id)}
              onClick={() => onSelectCable(cable.id)}
              className="w-full px-3.5 py-2.5 text-left flex flex-col gap-1.5 border-l-2 transition-colors hover:bg-[var(--bg-surface-2)]"
              style={{
                borderColor: 'var(--border-hairline)',
                borderLeftColor: selected ? 'var(--accent-signal)' : 'transparent',
                backgroundColor: selected ? 'var(--bg-surface-2)' : 'transparent',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: STATUS_DOT[cable.status] }}
                  />
                  <span
                    className="text-[13px] font-medium truncate"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {cable.name}
                  </span>
                </div>
                <span className="mono-data text-[12px] shrink-0" style={{ color: 'var(--accent-signal)' }}>
                  {cable.designCapacityTbps} Tbps
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>
                  {cable.lengthKm.toLocaleString()} km · {cable.fiberPairs} FP
                </span>
                <span>RFS {cable.rfsYear}</span>
              </div>

              {/* Precision 1px-bordered Capacity Share Micro-Bar */}
              <div
                className="w-full h-1.5 border overflow-hidden"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
                aria-hidden="true"
              >
                <div
                  style={{
                    width: `${capPct}%`,
                    height: '100%',
                    backgroundColor: selected ? '#FF5500' : '#4E4E5E',
                  }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
